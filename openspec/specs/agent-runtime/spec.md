# agent-runtime Specification

## Purpose

定义模型接入层的契约:统一 Runtime 接口隔离具体 provider,支持可替换实现——真实 provider 走原生 function calling 并覆盖流式与非流式行为,Mock Agent 离线可用。使上层 Harness 与工具体系不绑定任何模型供应商。

## Requirements

### Requirement: 统一 Runtime 接口
Agent Runtime 的接口定义必须(MUST)位于 `src/shared/`:包含发起对话、接收事件流(文本增量、工具调用、工具结果、错误)的统一签名。对话面板与工具执行层必须(MUST)只依赖该接口,禁止依赖任何具体供应商实现。用户在对话面板发出的一条消息即一条用户指令。Runtime 必须(MUST)在指令发起时生成新的 `episode` ID(全局唯一字符串,UUID v4)并传入工具执行上下文,同一用户指令触发的全部工具执行共享同一 `episode`;`episode` 由工具执行层只引用不生成(见 design D14)。

#### Scenario: 调用方与实现解耦
- **WHEN** 对话面板发起一轮用户指令
- **THEN** 面板通过 shared 接口接收事件流,对当前注入的是哪一个 Runtime 实现无感知

#### Scenario: episode 生成与共享
- **WHEN** 一条用户指令依次触发多次工具调用,随后用户发起下一条指令
- **THEN** 第一条指令的全部工具执行共享同一 `episode`,第二条指令的工具执行使用新的 `episode`

### Requirement: 可替换实现
Runtime 接口必须(MUST)至少有三个实现:Mock Agent、OpenAI 兼容实现、Anthropic 实现,由组装层注入选择。同一套脚本化测试场景必须(MUST)在 Mock 实现与真实供应商实现上都能通过,以验证可替换性成立;CI 中该验证仅以 Mock 实现执行,真实供应商实现的一致性在 M2 里程碑末联调与 M4 交叉验收时人工验证(可录制回放),不进入 CI 门禁。

#### Scenario: 切换实现
- **WHEN** 组装层将注入的 Runtime 从 Mock 切换为任一真实供应商实现
- **THEN** 对话面板与工具链路无需任何代码改动即可工作

#### Scenario: 可替换性验证
- **WHEN** 运行同一套脚本化对话场景的测试
- **THEN** Mock 实现与真实供应商实现在同一接口契约下均通过

### Requirement: provider 原生 function calling
工具调用必须(MUST)使用 provider 原生 function calling 机制(OpenAI tools 或 Anthropic tool_use),禁止通过提示词要求模型输出裸 JSON。模型产生幻觉元素 ID 时,必须(MUST)依赖工具校验层返回的 tool result 错误实现自纠。

#### Scenario: 工具调用回合
- **WHEN** 模型决定调用画布工具
- **THEN** 调用经由 provider 原生 tool calling 通道传递到 Tool Registry,参数结构由 provider 协议保证

### Requirement: 流式与非流式行为
纯文本回复必须(MUST)流式输出到对话面板;包含工具调用的回合在执行层面必须(MUST)保持参数收齐后才进入执行链路的非流式门禁;在此前提下,Runtime 允许(MAY)在收齐完整参数并发出 `tool-call` 之前,通过 `AgentEvent` 的 `tool-call-args-delta` 事件增量上报工具参数文本分片(`callId`、`toolName`、`delta`、`partialJson`、`episode`),仅供上层乐观 UI 预览使用,不得(MUST NOT)据此提前执行工具或写入持久化状态。

每次 `tool-call-args-delta` 上报必须(MUST)同时满足以下契约不变量:
- 同一 `callId` 的全部 `tool-call-args-delta` 必须(MUST)早于配对的 `tool-call` 事件到达,且 `callId` 全程稳定一致;
- `delta` 必须(MUST)为非空字符串,`partialJson` 必须(MUST)等于该 `callId` 截至当前(含本片)所有 `delta` 按序拼接的结果,且末片 `partialJson` 解析后的对象等于配对 `tool-call.call.input`;
- `episode` 必须(MUST)与本轮 `episode-started.episode` 及配对 `tool-call.episode` 严格一致;
- 若上游流式分片尚未携带稳定的调用标识或工具名,Runtime 必须(MUST)先缓冲参数分片待身份与工具名齐备后再补发,不得(MUST NOT)提前发出无稳定 `callId` 或空 `toolName` 的增量事件;
- 收到 `tool-call-args-delta` 时消费方与 Harness 不得(MUST NOT)触发 `tool-started`、`ToolRegistryFacade.execute` 或任何对 `CanvasStore` / `AgentSession` 的写入。

#### Scenario: 混合回复
- **WHEN** 一轮回复先输出说明文本再发起工具调用
- **THEN** 文本部分流式到达面板,工具调用部分在参数收齐后进入执行链路

#### Scenario: 工具参数流式增量预览事件与执行门禁不变量
- **WHEN** Runtime 在接收模型工具调用参数的过程中发出一个或多个 `tool-call-args-delta` 事件,随后在参数收齐后发出同 `callId` 的 `tool-call` 事件
- **THEN** 所有增量事件满足 `callId` 稳定、`delta` 非空、`partialJson` 等于累计拼接、`episode` 与 `episode-started` / `tool-call` 一致;在 `tool-call` 到达之前不得触发 `tool-started`、`executeTool` 及任何 `CanvasStore`/`AgentSession` 写入,工具实际执行仅在完整 `tool-call` 到达后触发

#### Scenario: 首片缺少调用标识或工具名时延迟补发
- **WHEN** 上游兼容服务的首条工具参数分片未携带 `id` 或 `function.name`,后续分片才补齐身份与工具名
- **THEN** Runtime 先缓冲已到达的参数分片而不提前发出无稳定 `callId` 或缺 `toolName` 的 `tool-call-args-delta`,待 `callId` 与 `toolName` 齐备后按不变量补发,保证后续 `delta` 拼接结果仍等于 `partialJson` 与最终 `tool-call.call.input`

#### Scenario: 旧消费方兼容忽略增量事件
- **WHEN** 仅处理既有 `AgentEvent` 分支的消费方(如旧 `switch` 逻辑)收到 `tool-call-args-delta` 事件
- **THEN** 该消费方安全忽略该事件且不抛错、不改变既有执行结果

### Requirement: Mock Agent 离线可用
Mock Agent 必须(MUST)在不依赖网络与真实模型 API 的前提下工作,支持脚本化驱动指定回复与工具调用序列,用于自动化测试、本地开发与无网络环境演示。

#### Scenario: 无网络环境
- **WHEN** 在无网络环境下使用 Mock 模式发起对话并请求画布改写
- **THEN** Mock Agent 按脚本返回文本与工具调用,画布改写链路完整可用

#### Scenario: 测试驱动
- **WHEN** 自动化测试需要构造确定的对话与工具调用序列
- **THEN** Mock Agent 可按脚本精确回放该序列,供测试断言

### Requirement: 离线智能动态规划 Mock Runtime

Mock Runtime 必须在（MUST）完整保留 `ScriptedRuntime.load(script)` 既有静态脚本回放行为的基础上，支持通过可选 `planTurn` 生成器在无网络环境下动态读取真实 `CanvasStore` 快照与实时 `ToolExecutionResult` 进行多步工具调用与流式文本回复；默认 `createAppAssembly` 接入 `createSmartMockPlanner` 后，命中流程类措辞的请求在空白画布首轮生成标准 6 元素流程、非空画布追加创建自动避开既有元素坐标包围盒；离线规划器所有回复必须（MUST）用元素可读名称（`src/canvas/elementDisplayName.ts`）指代元素，不得（MUST NOT）输出元素 ID 或「registry」「chip」等内部术语。

#### Scenario: 显式静态脚本回放与动态规划切换
- **WHEN** 调用方通过 `runtime.load(script)` 装载静态脚本或未装载脚本且注入 `planTurn`
- **THEN** 装载静态脚本的实例严格按静态脚本顺序回放，未装载静态脚本的实例则经由 `planTurn` 产出动态工具调用并在 `resume` 后继续获取真实工具执行结果

#### Scenario: 非空画布防重叠追加与版本汇总
- **WHEN** 在已有元素的画布上经默认 Mock Runtime 先发起创建流程指令，再发起“总结谁改了什么”或画布体检修复指令
- **THEN** 新建流程坐标位于已有元素下缘安全间距之外，后续总结或修复指令调用真实 `summarize_canvas_history`、`inspect_canvas`、`connect_elements`、`arrange_elements` 等内置工具并在回复里用元素可读名称说明涉及的元素

### Requirement: 三供应商真实 HTTP SSE 可替换性验证
在同一 `createAppAssembly` 与 `AgentPanel` 装配链路及真实 `CanvasStore`、`ToolRegistry` 上，`mock`、`openai-compatible` 与 `anthropic` 三种 `AgentRuntimeProvider` 必须（MUST）均可完成同一套“创建带连线节点 → 调用只读工具汇报历史变更”多轮对话流程，无需对面板组件做任何分支修改。

#### Scenario: 三套 Runtime 经同一装配入口达成一致画布终态
- **WHEN** 分别注入 Mock 规划器、`OpenAICompatibleProvider`（连接真实本地 HTTP SSE 服务）与 `AnthropicProvider`（连接真实本地 HTTP SSE 服务并携带思考签名续接）运行同一组两轮指令
- **THEN** 三组运行的 `CanvasStore` 均写入由 `agent` 归因的图形与连线元素，且均完成工具执行记录渲染与版本总结回复

### Requirement: 离线智能规划器完整对接五类单源规则体检修复
当离线智能规划器 `createSmartMockPlanner` 收到工作台顶栏或用户发出的五类 `inspectCanvasDocument` 体检修复提示词（`isolated-node`、`overlapping-elements`、`hierarchy-disorder`、`duplicate-content`、`unnamed-shape`）时，必须（MUST）调用 `inspect_canvas` 并针对性执行原位修复工具（全图自由图形 `connect_elements`、坐标 `arrange_elements`、空白与重复文案 `update_elements`）及复检校验，不因先前选中子集元素而遗漏画布上的其余孤立图形；`connect_elements` 只连接至少一端为孤立节点的相邻图形，不得（MUST NOT）在两个本来各自连通的集群之间新增桥接连线，且不得（MUST NOT）劫持用户带选区的普通连线或排布指令。

#### Scenario: 选区锁定子集时点击体检修复仍联通全图孤立图形并去重重排
- **WHEN** 画布同时存在双向环路、重复文案图形以及未进入当前选区的孤立图形，且用户发出 `rule-engine.ts` 生成的 `hierarchy-disorder` 修复建议
- **THEN** 规划器执行 `inspect_canvas` 后调用 `connect_elements` 联通全图孤立图形（不桥接既有集群）、调用 `arrange_elements` 重排位置并调用 `update_elements` 为重复副本追加不与既有元素重名的区分序号后缀

#### Scenario: 带选区的显式连线与排布指令不被体检分支劫持
- **WHEN** 画布存在 3 个未连线的自由图形且用户仅选中其中 2 个，并发出带工具名的显式排布或连线指令（如“用 `arrange_elements` 纵向排布选中节点”或“帮我用 `connect_elements` 连接选中节点”）
- **THEN** 规划器直接路由至选区排布或选区连线分支，不调用 `inspect_canvas`，也不排布或连接选区外的第 3 个图形

### Requirement: Mock 规划器生成的文本元素不写死文字色

离线智能规划器 `createSmartMockPlanner` 创建的文本元素不得（MUST NOT）写死文字颜色；元素未显式指定颜色时，渲染层必须（MUST）回退到当前画布视觉主题的文字色，使 Mock 生成的标题节点在深色与浅色画布上都可读。

#### Scenario: Mock 标题节点在深浅画布上均可读

- **WHEN** 分别在 4 套深色预设与 4 套浅色预设的空白画布上经 Mock 创建示例流程
- **THEN** 标题文本元素的样式不含 `color`，其画布文字取当前预设的文字色，文字与底色按 WCAG 公式实测的对比度不低于 4.5:1；自带实色底的步骤图形保持原有显式配色

#### Scenario: 非空画布追加创建的标题同样不写死颜色

- **WHEN** 在已有元素的画布上经 Mock 追加创建流程
- **THEN** 追加创建的标题文本元素样式同样不含 `color`

### Requirement: Agent 创建内容的边界策略

Agent 创建的内容允许（MAY）超出画板范围，不做与用户拖拽一致的夹取；超出画板的内容由工作台保证可见与可达（见 `canvas-rendering` 与 `canvas-interactions`）。离线 Mock 追加生成时必须（MUST）把新内容放在既有内容下方并保持间距、不得（MUST NOT）与既有元素重叠；一组内容不得（MUST NOT）骑跨画板下边缘——按常规间距恰好横跨时必须（MUST）整组下移到画板之下。该策略不得（MUST NOT）使 Mock 评测基线回归。

#### Scenario: 画板将满时整组仍放得下

- **WHEN** 既有内容的底边距画板下边缘还足够放下一组内容，Mock 在其后追加生成
- **THEN** 新内容紧接在既有内容下方并保持间距，整组仍在画板范围内

#### Scenario: 画板将满时一组内容会横跨边缘

- **WHEN** 按常规间距新的一组会横跨画板下边缘（标题在画板内、步骤框在画板外），Mock 追加生成
- **THEN** 这一组整体下移到画板之下，不骑跨边缘，也不压在既有内容上

#### Scenario: 画板已满后继续向下追加

- **WHEN** 既有内容已经到达或超出画板下边缘，Mock 继续追加生成
- **THEN** 新内容继续追加在既有内容下方，不夹取回画板范围内；生成结束后视图跟随使其进入视野

#### Scenario: Mock 评测基线不回归

- **WHEN** 运行 `npm run eval:mock`
- **THEN** 35 题全部通过，通过率与零误伤率均为 100%

### Requirement: 默认 Mock 模式首次体验的诚实回复

离线规划器（`createSmartMockPlanner`）在未命中任何已支持规则时，必须（MUST）如实说明离线演示支持的范围与如何切换到真实模型，不得（MUST NOT）写入与输入内容无关的固定流程；离线演示支持的范围（示例流程、时间线、对比表、思维导图、海报，以及整理 / 体检 / 解释类指令）与切换真实模型的入口必须以单一事实来源导出，供回复与起始页说明共用同一份措辞。明确指出「流程」类措辞的请求必须（MUST）继续生成三步示例流程，但流程标题必须（MUST）取自输入主题；离开主题的三个步骤必须（MUST）在回复中说明只是占位。全部回复文本必须（MUST NOT）出现 `el-id-` 字样、`registry`、`chip` 等内部说法；涉及元素时一律使用可读名称。

#### Scenario: 未命中规则的指令说明范围并给出切换入口

- **WHEN** 用户在默认 Mock 模式向空白或非空画布发送一条不命中任何已支持规则的指令
- **THEN** Agent 回复说明当前是离线演示、不支持这条指令、支持的范围，并给出切换到真实模型的入口
- **AND** 画布不新增与输入无关的元素，本轮没有任何工具执行记录

#### Scenario: 流程类请求的标题取自输入主题

- **WHEN** 用户在默认 Mock 模式发送「画一个电商下单流程，包含支付和发货」
- **THEN** 生成的流程标题体现输入主题（如「电商下单流程」），回复用标题指代该流程并说明三个步骤只是占位
- **AND** 回复不含元素 ID 与「registry」「chip」等内部说法

#### Scenario: 在工作区发送未命中规则的指令不改动画布

- **WHEN** 画布上已有元素时发送一条未命中任何已支持规则的指令
- **THEN** 画布元素逐个字段保持原样，对话流可见文本不含 `el-id-`，也不含内部说法

### Requirement: 离线演示下就地微调快捷项的确定效果

在默认 Mock 模式下，画布统一指令栏选区快捷微调胶囊（原选中工具条「就地微调」入口已下线）的三个 `INLINE_QUICK_ACTIONS` 快捷项（精简文案 / 扩展关联节点 / 统一排版风格）必须（MUST）各自产生确定结果：能在离线演示内做到的（精简文案、统一排版风格）必须（MUST）让被选元素产生可见变化，并在回复里说明这一点只是离线演示的固定规则；做不到的（扩展关联节点）必须（MUST）在回复里明确说明需要真实模型且不改动画布。快捷项的 `label` 与 `prompt` 必须（MUST）由画布统一指令栏（`CanvasCommandBar`）与离线规划器共用同一份 `INLINE_QUICK_ACTIONS` 定义，避免两边措辞失配。

#### Scenario: 精简文案截短节点文字

- **WHEN** 用户选中一个文字较长的节点并点击「精简文案」
- **THEN** 节点文字被截短（保留第一句），回复说明已精简的元素名称与「离线演示只做截短、没有改写措辞」

#### Scenario: 统一排版风格让节点产生可见变化

- **WHEN** 用户选中一个图形节点并点击「统一排版风格」
- **THEN** 该节点换成统一配色，图形尺寸与位置不变，回复说明已统一的元素名称与离线演示套用的固定规则

#### Scenario: 扩展关联节点如实说明需要真实模型

- **WHEN** 用户选中元素并点击「扩展关联节点」
- **THEN** 画布不新增元素，回复明确说明离线演示做不到并给出切换到真实模型的入口

### Requirement: `@` 提及组合的用户指令不回显元素 ID

`composePromptWithContext` 组合出的用户指令文本会作为用户消息显示在对话里，因此必须（MUST）只写被提及元素的可读名称，不得（MUST NOT）回显 `(el-id-…)`，也不得（MUST NOT）在名称外再套一层引号造成嵌套括号；被提及元素 ID 仍必须（MUST）由 ContextBuilder 通过 `mentionedIds` 结构化注入 `<canvas_context>`，去掉文本里的 ID 不减损模型可用信息。

#### Scenario: 带 `@` 提及发送消息对话流不含元素 ID

- **WHEN** 用户在画布工作台通过 `@` 提及一个元素并发送消息
- **THEN** 用户消息气泡只写元素可读名称（如「矩形「用户指令」」），不含 `el-id-`，也不出现嵌套引号
- **AND** Agent 回复用元素名称指代被提及的元素，整个对话流可见文本不含 `el-id-`

### Requirement: 供应商请求失败必须保留状态码与服务端说明并编排为可读文案

真实 provider 适配器在 HTTP 响应为非 2xx 时必须（MUST）在错误对象上保留状态码与完整响应体，并从响应体中解析出服务端说明（依次识别 `{ error: string }`、`{ error: { message } }`、`{ message }`、纯文本与 HTML 标题）；错误文案必须（MUST）由状态码映射为「发生了什么 / 建议做什么 / 服务端原文与状态码」三行固定格式，不得（MUST NOT）只报告状态码。请求没有送达服务端或回复中途断开时，Runtime 必须（MUST）分别给出「无法连接」与「连接中断」的可读文案并保留原始错误文本。错误事件的可重试标记与既有重试策略必须（MUST）保持不变；状态码映射、文案与解析必须（MUST）集中在 `src/agent/` 下的单一模块。

#### Scenario: 同源代理返回 401 与中文说明

- **WHEN** 服务端代理返回 HTTP 401 且响应体为 `{ "error": "OPENAI_API_KEY 未配置" }`
- **THEN** OpenAI-compatible 与 Anthropic 适配器抛出的错误都保留状态码 401 与原始响应体
- **AND** message 为「API Key 未配置或无效，请到设置 → 连接大模型供应商填写」、对应的建议动作、以及「服务端返回（HTTP 401）：OPENAI_API_KEY 未配置」三行

#### Scenario: 模型不存在、限流与服务端故障按状态码归类

- **WHEN** 服务端分别返回 404（模型不存在）、429（限流）与 5xx（服务端故障）
- **THEN** 错误文案分别说明「模型不存在，或当前供应商不提供这个模型」并建议检查默认模型名称、「请求过于频繁，或调用额度已用完」并建议稍后重试、「大模型服务暂时不可用」并建议稍后重试
- **AND** 每条文案的第三行都带有实际状态码与服务端说明原文

#### Scenario: 请求没有送达服务端或回复中途断开

- **WHEN** 请求在送达服务端之前失败（如 `Failed to fetch`），或流在结束标记之前中断
- **THEN** Runtime 发出的错误事件 message 分别为「无法连接到大模型服务」与「连接中途断开，回复没有接收完整」的可读文案及建议动作
- **AND** 原始错误文本保留在第三行，错误事件的 `retryable` 仍为 `true`

#### Scenario: 不是供应商失败的错误保持原文

- **WHEN** Runtime 捕获到的是带自有说明的 `ProviderRequestError`（如工具入参不是合法 JSON）或其它未知错误
- **THEN** 错误事件的 message 保持原文，不被改写成连接失败或服务端失败

#### Scenario: 可读文案可被还原为结构化信息

- **WHEN** 对编排后的错误文案执行还原解析
- **THEN** 得到失败类别、可读文案、建议动作、状态码（没有收到服务端响应时为空）与服务端说明原文
- **AND** 对不符合该格式的文本（其它 Runtime 错误、Mock 失败脚本）返回空

### Requirement: 供应商适配器与 Mock Runtime 的工具参数增量上报
Anthropic 适配器、OpenAI 兼容适配器与 `ProviderRuntime` 必须（MUST）在流式接收模型工具调用参数分片时实时向上层发出 `tool-call-args-delta` 事件，携带稳定的 `callId`、`toolName`、本次新增分片 `delta`、截至当前的累计参数文本 `partialJson` 以及当前 `episode`；该事件仅用于乐观预览，完整 `tool-call` 仍必须在参数收齐后发出。Mock Runtime 必须（MUST）支持将工具调用参数按自定义分片分段发出 `tool-call-args-delta` 事件后再发出完整 `tool-call`，以支持离线本地验证与自动化测试。

#### Scenario: Anthropic 适配器流式上报 input_json_delta
- **WHEN** Anthropic Messages SSE 依次推送多个 `content_block_delta`（`delta.type === 'input_json_delta'`）后推送 `content_block_stop`
- **THEN** 适配器对每个非空分片按序产出 `tool-call-args-delta`（`partialJson` 逐步累积），并在块结束时产出同 `callId` 的完整 `tool-call`

#### Scenario: OpenAI 兼容适配器流式上报 function.arguments 增量
- **WHEN** OpenAI Chat Completions SSE 依次推送多个携带 `delta.tool_calls[].function.arguments` 的分片后结束
- **THEN** 适配器对每个非空参数分片按序产出 `tool-call-args-delta`（`partialJson` 逐步累积），并在流结束时产出同 `callId` 的完整 `tool-call`

#### Scenario: Mock Runtime 分段吐出工具参数
- **WHEN** 脚本化 Mock Runtime 为某次工具调用配置了多个参数分片并执行该轮对话
- **THEN** Runtime 按序发出对应次数的 `tool-call-args-delta` 事件，随后发出包含完整解析入参的 `tool-call` 事件

### Requirement: 兼容流式增量的文本边界
OpenAI 兼容适配器 SHALL 仅将非空字符串及文本块中的字符串传给文本流。

#### Scenario: 工具帧无文本
- **WHEN** 增量的 content 为 null 或非文本对象且携带合法工具调用
- **THEN** 不发送文本增量，工具调用仍然保留

#### Scenario: 混合内容块
- **WHEN** 增量包含按顺序排列的文本与非文本块
- **THEN** 只按原序输出文本，保留空格，不丢弃同帧推理信息

### Requirement: DeepSeek V4.1 思考模式与多步推理回传
OpenAI 兼容适配器在调用 DeepSeek V4.1 系列模型（如 `deepseek-flash`、`deepseek-v4-pro`）时，SHALL 在开启思考强度时同时注入 `thinking: { type: 'enabled' }` 与 `reasoning_effort`，并在多步工具调用的后续 `assistant` 消息中回传上一轮累积的 `reasoning_content`。

#### Scenario: DeepSeek V4.1 开启思考并执行多步工具调用
- **WHEN** 使用 `deepseek-flash` 且 `thinkingEffort` 为 `high` 执行多步工具调用
- **THEN** 首轮请求体包含 `thinking: { type: 'enabled' }` 与 `reasoning_effort: 'high'`，且次轮请求中的 `assistant` 工具调用消息携带首轮捕获的 `reasoning_content`

#### Scenario: DeepSeek V4.1 关闭思考模式
- **WHEN** 使用 `deepseek-flash` 且 `thinkingEffort` 为 `none`
- **THEN** 请求体省略 `thinking` 与 `reasoning_effort` 字段

### Requirement: 离线规划器限定连线删除范围

离线规划器必须（MUST）在调用删除工具前确定操作对象和范围。删除连线时只允许传入自由连线的真实 ID，不得（MUST NOT）传入端点、其他节点或场景子元素。无法确定范围时不执行写入，且不得把删除指令当成新增连线指令。

#### Scenario: 明确清空所有连线
- **WHEN** 画布上有 16 张卡片和 15 条自由连线，无选区或提及，用户输入「请删除全部连线」「移除所有连线」或「清空连线」
- **THEN** 删除计划只包含这 15 条连线，取消后保留全部 31 项，批准后卡片的文字、位置和样式不变，可通过一次撤销恢复连线

#### Scenario: 明确上下文只在原范围内生效
- **WHEN** 用户提及或选中连线、卡片或场景子元素的混合集合后请求删除连线
- **THEN** 有提及时只考虑提及集合，否则只考虑选区，只删除其中的自由连线。若没有匹配项，即使有「全部」字样也不扩大范围

#### Scenario: 单条连线、无连线及含糊的请求
- **WHEN** 明确清空仅有的一条自由连线，或没有可删除连线、指令包含无法识别的筛选、否定或询问
- **THEN** 前者只移除该连线并保留端点，后者保持文档和事务不变并提供可理解的说明

#### Scenario: 仍可按原有方式删除元素
- **WHEN** 用户明确清空全部元素或删除选中的元素
- **THEN** 继续按原有目标和级联规则执行，批量删除仍经既有审批

#### Scenario: 限定条件里省略完整的连线名称
- **WHEN** 在空选区或混合选区中，要求删除所有红线、指向某节点的边等目前不支持的子集
- **THEN** 不调用写入工具，不选择任何端点，不改变文档和事务。即使完整名称未被识别，也不能只凭「所有」或「清空」扩大为全图删除

#### Scenario: 后续补线动作或并列的元素名称不被当成单独删线
- **WHEN** 输入「请清空全部元素和连线」「请删除选中的元素，并补齐连线」或「清除重复节点并补充连线」
- **THEN** 第一项遵循清空与级联审批，在存在显式上下文时不得扩大范围。第二项只提交当前选区或提及的自由元素，说明补线未执行，范围为空时不改动。第三项走原有体检流程，根据结果处理重复节点和缺线。

#### Scenario: 有补线字样的危险歧义仍不写入
- **WHEN** 删除请求中的对象是无法解析的连线子集，或出现否定、保留条件、询问，即使还提到补齐连线
- **THEN** 不触发删除、补线或体检修复，不新增事务，不修改文档

#### Scenario: 提及的名称中含有其他操作关键词

- **WHEN** 已提及的元素名含有「汇报」「体检」「重复节点」，在提及后明确请求删除元素、清空连线或删除选区后补线
- **THEN** 只使用提及范围内的适用对象，不因名称触发历史总结、体检或其他修改。若提及已失效，不回退到选区或整图。

#### Scenario: 提及名称本身含中英文冒号
- **WHEN** 自动提示以「针对元素」开头，使用中文引号标记的标题出现全角或半角冒号，例如矩形「风险：等待复查」
- **THEN** 名称内部冒号不作为指令分隔符。操作只根据外层分隔符后的内容解析，标题中的动词也不得触发删除。

#### Scenario: 混合选区中的边或线带括号、附言或标签限定
- **WHEN** 同时选中端点和连线，要求「删除选中的边（只删一条）」「删除选中的红线之一」「删除线的标签」，或者在简称后追加当前不支持的操作
- **THEN** 不调用写入工具，不触发审批，不改变选区中的任一元素，刷新后文档不变。普通位置描述「删除左边的节点」仍可以按提及或选区执行，明确要求「删除选中的边」时只移除选中的自由连线。

#### Scenario: 明确建图的主题含有删除或清除
- **WHEN** 用户要求「生成账号删除的处理时间线示例」或「绘制数据清除的时间线示例」
- **THEN** 继续生成时间线，不把图名中的「线」解释成待删除的连线。

#### Scenario: 普通删除不能把选区中的关系或局部属性当成元素本身
- **WHEN** 混选一张卡片和一条连线、只选择节点或显式提及节点后，输入「请删除选中节点之间的关系」「清除选中的路径」「删除选中图形的文字」等不支持的命令
- **THEN** 不调用工具，不新增事务，不弹出审批，说明无法确定范围。刷新后保留原卡片和连线，显式提及也不能成为误删整个元素的理由。

#### Scenario: 可确定的指代继续按原范围操作
- **WHEN** 请求删除选中的这些卡片，或提及「废弃草稿 A」和「废弃草稿 B」后请求「请删除这两个废弃草稿节点」
- **THEN** 只删除明确指代的元素并执行既有级联规则。若数量或名称与当前目标不符，不扩大范围或忽略限制。使用「这个」「它」等单数指代时也必须只有一个目标。

#### Scenario: 位置与序号用来描述已确定的单一元素
- **WHEN** 选中或提及单个相应的元素后，要求「删除左边第二个节点」「删除左边的图片」「删除左边第二个文本框」「删除左边的六边形」
- **THEN** 删除工具只收到选区或提及中的那个目标。多目标无法消歧、要求「删除左边第二条边」或另带「红线之一」时不写入。

#### Scenario: 主题中的删除词与明确拒绝建图
- **WHEN** 分别输入「请做一份账号删除的处理时间线示例」「请不要生成路线图」「请不要生成账号删除的路线图」
- **THEN** 首句只建时间线。后两句说明未生成示例，不触发删线指引，不调用工具，不修改画布。

#### Scenario: 按选区或提及删除后再补线的近义表达
- **WHEN** 输入「请删除所选的卡片，并补齐连线」或「请删除选中的元素，接着补齐连线」
- **THEN** 按提及优先、其次选区的顺序确认目标，只提交删除并提示补线未执行。若无上下文或要求删除不明确的子集，画布不变。

#### Scenario: 指定删除节点时不直接删除无关连线
- **WHEN** 选区或提及中只有一条连线，或同时包含一个自由节点和一条与它无关的线，要求「删除选中的节点」或「清除所选节点并补充连线」
- **THEN** 只有线时零调用、零事务且无审批。混选时只提交节点，保留无关线。节点本身的关联线仍按原有级联规则处理。刷新后与操作结果一致，撤回可恢复原图。

#### Scenario: 限定图形与明确并列的连线
- **WHEN** 画布包含自由图形、独立文本、图片及场景，用户要求删除全部图形、仅选中图形、或明确删除图形和连线
- **THEN** 只在原范围内删除自由图形并保留其他类别。明确并列连线时，可一并移除范围内的自由连线。要求圆形、方块等具体类别时，不匹配的选区或提及不能被删除。

### Requirement: 离线删除区分图名和独立操作
离线规划器 MUST 保留图名中的删除词，按明确的查找或解释请求只读处理。否定建图后有独立操作时，后续操作仍受原有范围与类型限制。

#### Scenario: 查找带删除字样的图名
- **WHEN** 用户要求「请查找账号删除的路线图中的风险」
- **THEN** 仅搜索「风险」，无画布事务

#### Scenario: 否定建图后删除所选对象
- **WHEN** 用户要求「先别画数据清除的时间线，删除左边第二个节点」且仅选中一个自由节点
- **THEN** 仅提交该节点，不创建场景

#### Scenario: 指定类型后补线
- **WHEN** 选中一个文本框并要求「删除所选的文本框，接着补齐连线」
- **THEN** 仅删除该文本框并说明未补线，类型不符时不写入

### Requirement: 离线删除重试保留原提及范围
离线规划器 MUST 使用 Harness 为本轮保留的显式提及列表。重试时不得读取新草稿中的提及来替换原目标，实际删除前仍核对当前画布。

#### Scenario: 重试前改动提及
- **WHEN** 用户选中 card0 和 edge0，点名 edge1 删除，首次执行失败后在草稿改为 edge2 或清空提及，再重试
- **THEN** 两次提交的目标都只有 edge1，成功后 card0、edge0、edge2 均保留
