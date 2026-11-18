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
纯文本回复必须(MUST)流式输出到对话面板;包含工具调用的回合必须(MUST)以非流式方式处理(工具调用参数在 provider 协议中分片增量到达,统一采用非流式收齐后处理)。

#### Scenario: 混合回复
- **WHEN** 一轮回复先输出说明文本再发起工具调用
- **THEN** 文本部分流式到达面板,工具调用部分在非流式收齐后进入执行链路

### Requirement: Mock Agent 离线可用
Mock Agent 必须(MUST)在不依赖网络与真实模型 API 的前提下工作,支持脚本化驱动指定回复与工具调用序列,用于自动化测试、本地开发与无网络环境演示。

#### Scenario: 无网络环境
- **WHEN** 在无网络环境下使用 Mock 模式发起对话并请求画布改写
- **THEN** Mock Agent 按脚本返回文本与工具调用,画布改写链路完整可用

#### Scenario: 测试驱动
- **WHEN** 自动化测试需要构造确定的对话与工具调用序列
- **THEN** Mock Agent 可按脚本精确回放该序列,供测试断言

### Requirement: 离线智能动态规划 Mock Runtime
Mock Runtime 必须在（MUST）完整保留 `ScriptedRuntime.load(script)` 既有静态脚本回放行为的基础上，支持通过可选 `planTurn` 生成器在无网络环境下动态读取真实 `CanvasStore` 快照与实时 `ToolExecutionResult` 进行多步工具调用与流式文本回复；默认 `createAppAssembly` 接入 `createSmartMockPlanner` 后，空白画布首轮示例请求生成标准 6 元素流程，非空画布追加创建自动避开既有元素坐标包围盒。

#### Scenario: 显式静态脚本回放与动态规划切换
- **WHEN** 调用方通过 `runtime.load(script)` 装载静态脚本或未装载脚本且注入 `planTurn`
- **THEN** 装载静态脚本的实例严格按静态脚本顺序回放，未装载静态脚本的实例则经由 `planTurn` 产出动态工具调用并在 `resume` 后继续获取真实工具执行结果

#### Scenario: 非空画布防重叠追加与版本汇总
- **WHEN** 在已有元素的画布上经默认 Mock Runtime 先发起创建流程指令，再发起“总结谁改了什么”或画布体检修复指令
- **THEN** 新建流程坐标位于已有元素下缘安全间距之外，后续总结或修复指令调用真实 `summarize_canvas_history`、`inspect_canvas`、`connect_elements`、`arrange_elements` 等内置工具并在回复中返回真实元素 ID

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
