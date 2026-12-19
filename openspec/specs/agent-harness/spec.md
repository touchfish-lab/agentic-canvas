# agent-harness Specification

## Purpose

定义 Agent turn 循环的编排契约:Harness 拥有完整 turn 循环,取消可贯通到 provider 并支持重试,校验流完整性与工具参数,运行模式(真实/Mock)可切换且模式标识反映真实模型。Harness 可脱离 UI 独立测试。

## Requirements

### Requirement: Harness 拥有完整 turn 循环

`AgentHarness` 必须（MUST）拥有一次用户指令的完整生命周期：创建 turn、消费 Runtime 事件、执行 tool-call、resume、结束或失败；UI 不得（MUST NOT）自行消费 Runtime 的工具循环。

#### Scenario: 文本 turn
- **WHEN** Runtime 只返回文本事件
- **THEN** harness 依次发出 turn-started、text-delta、turn-finished，UI 不执行任何工具

#### Scenario: 工具 turn
- **WHEN** Runtime 发出 tool-call
- **THEN** harness 调用注入的 executeTool，将结果 resume 给 Runtime，并继续消费直到 turn-done

### Requirement: 取消与重试

Harness 必须（MUST）支持取消进行中的 turn，并把取消与失败区分；重试必须（MUST）创建新 turn，不得复用未完成的工具状态。

#### Scenario: 用户停止
- **WHEN** 用户在工具执行前调用 stop
- **THEN** harness 发出 turn-aborted，未完成的 tool-call 不再执行

#### Scenario: 失败后重试
- **WHEN** 一个 turn 因 provider 错误失败，用户重试
- **THEN** 新 turn 保留用户消息，旧 turn 的未完成 assistant/tool 记录被标记为丢弃

### Requirement: 取消贯通到 provider

取消必须（MUST）沿 harness → runtime → provider 传递 AbortSignal，真正中断上游请求，而不是只停止本地消费；被取消的 turn 必须以 `aborted` 错误码结束且不可自动重试。

#### Scenario: 停止时上游仍在生成
- **WHEN** 用户在一轮请求进行中调用 stop
- **THEN** provider 请求被 abort，harness 发出 turn-aborted，runtime 返回 `{ code: 'aborted', retryable: false }`，不记录为失败

### Requirement: 流完整性与工具参数校验

Provider 适配层必须（MUST）区分「流正常结束」与「流被截断」：缺少完成标记（OpenAI 的 `[DONE]`/`finish_reason`、Anthropic 的 `message_stop`）时不得（MUST NOT）把已收到的部分内容当作成功轮；工具参数不是合法 JSON 对象时必须（MUST）报错，不得（MUST NOT）用空参数执行工具。

#### Scenario: 流在中途断开
- **WHEN** 上游连接在完成标记前关闭
- **THEN** 适配层抛出可重试错误，仅当本轮尚未重试且本步尚无正文、参数片段和完整调用时可重试一次。无法恢复时 UI 显示失败

#### Scenario: 工具参数损坏
- **WHEN** provider 返回的 tool-call arguments 无法解析为 JSON 对象
- **THEN** 适配层抛出 `ProviderRequestError`，该损坏调用不执行，画布不产生半成品变更；满足相同安全重试条件时可要求模型拆分参数后重试

#### Scenario: 已经显示工具参数时中断

- **WHEN** 已收到正文、工具参数片段或完整工具调用，随后上游中断
- **THEN** 系统 MUST 停止该步并提示错误，不自动重放本步。

### Requirement: Harness 可独立测试

Harness 必须（MUST）在不依赖 React DOM 的情况下被驱动和断言其事件序列。

#### Scenario: 并发发送被拒绝
- **WHEN** 一个 turn 尚未结束时有第二次 send
- **THEN** 第二次调用立即抛出「不能并发」错误，不覆盖进行中的 turn

#### Scenario: 纯 TypeScript 测试
- **WHEN** 测试注入 Mock Runtime 与 executeTool stub
- **THEN** 可以断言事件顺序、工具调用参数和 resume 次数

### Requirement: 模式标识反映真实模型

面板必须（MUST）显示当前 provider 与模型：Mock 显示“Mock 模式”，真实 provider 显示 `<provider> · <model>`，未配置模型时显示“默认模型”；标识不得（MUST NOT）暴露 baseURL、key 或任何凭据。

#### Scenario: 配置真实 provider
- **WHEN** `VITE_AGENT_PROVIDER=openai-compatible`、`VITE_AGENT_MODEL=gpt-4o-mini`
- **THEN** 面板模式标识为 `OpenAI · gpt-4o-mini`

#### Scenario: 未配置模型
- **WHEN** 只配置了 provider
- **THEN** 标识为 `OpenAI · 默认模型`，而不是空白或 undefined

### Requirement: 运行模式可切换

面板必须（MUST）在配置了真实 provider 时提供 Mock / 真实 provider 的选择；切换只替换 runtime，不得（MUST NOT）清空 store、会话记录或本地文档。turn 运行中必须（MUST）禁用切换；选择必须（MUST）持久化，读到无法识别的值或存储不可用时回落 Mock 并给出一次可见提示。

#### Scenario: 切换到真实 provider
- **WHEN** 用户在面板选择真实 provider
- **THEN** 模式标识变为 `<provider> · <model>`，选择写入本地键 `ac::agent::mode::v1`，既有消息仍在

#### Scenario: 本轮正在运行
- **WHEN** turn 尚未结束
- **THEN** 模式选择器禁用，并提示本轮结束后可切换

#### Scenario: 存档损坏
- **WHEN** `ac::agent::mode::v1` 的值不是 `mock`/`real`
- **THEN** 以 Mock 启动并显示「本地模式设置无法识别,已回到 Mock 模式」

#### Scenario: 选了 real 但环境没配置 provider
- **WHEN** 本地存的是 `real` 而 `VITE_AGENT_PROVIDER` 未配置
- **THEN** 实际使用 Mock，模式标识为 `Mock 模式`

### Requirement: 组装层注入实时协同身份与只读工具预览直通

应用顶层组装与宿主必须（MUST）保证多人协同身份、Dry-Run 只读直通及同源向量代理在开发态与独立生产态下行为一致：
1. 工作台装配 `AgentPanelDeps` 时必须（MUST）注入当前会话的本地操作者集合（同时包含本地单机 `actorId` 与协同会话 `selfPeer.actorId`）以及在线协作者昵称映射，且在线成员变化不得（MUST NOT）销毁正在运行的会话实例；
2. 面板适配层在开启 Dry-Run 预览确认模式时必须（MUST）对所有只读内置工具（含 `summarize_canvas_history` 与 `inspect_canvas`）跳过预演拦截直接执行；
3. 独立 Node 服务端 `createAgenticServer` 必须（MUST）与开发服务器同源挂载 `POST /api/embeddings` 并实施一致的密钥回退与请求体体积保护。

#### Scenario: 协同会话中本机与远端事务在上下文中准确归因
- **WHEN** 用户在工作台中拥有协同会话 `selfPeer.actorId` 与在线协作者昵称映射，并触发 Agent 上下文构建或 `summarize_canvas_history`
- **THEN** `selfPeer.actorId` 提交的事务归因为本地用户（`local-user`），远端协作者提交的事务归因为 `remote-user` 并携带协作者昵称，且成员列表更新不触发 `AgentHarness` 重建

#### Scenario: Dry-Run 预览模式下调用新增只读工具不触发确认拦截
- **WHEN** 用户开启 `previewMode: true`，模型调用 `summarize_canvas_history` 或 `inspect_canvas`
- **THEN** 适配层不调用 `dryRunTool`、不弹出待确认状态，直接调用 `executeTool` 返回只读分析结果

#### Scenario: 独立生产服务端同源提供 `/api/embeddings`
- **WHEN** 客户端向 `createAgenticServer` 发起 `POST /api/embeddings`
- **THEN** 未配置密钥时返回 HTTP 503，请求体超过 512KB 时返回 HTTP 413，配置有效密钥与上游时返回 HTTP 200 与嵌入向量数组

### Requirement: 无头 AI 工作流评测套件与四层自动评分闭环
系统必须（MUST）提供不依赖浏览器 DOM、通过 `HarnessPlugin` 直接挂载真实 `AgentHarness`、`CanvasStore` 与 `ToolRegistry` 的无头工作流评测框架，覆盖从零结构化生成、选区局部精修、脏乱画布诊断修复、大画布检索与多轮记忆、冲突避让与错误自纠、多人协同汇报与防提示词注入六大工作流类别，默认以零额外模型调用成本执行结构不变量、单源规则引擎健康评分、工具轨迹与选区外零误伤三层确定性评分，支持按需启用 `--judge` 语义评分、多次试验 `Pass@1` / `Pass^k` 统计、失败根因归类与抗饱和自动扰动扩题。

#### Scenario: 选区局部编辑误伤非目标元素或越权执行写工具时判定失败并归类根因
- **WHEN** 评测用例启用选区外零误伤保护或禁用破坏性写工具，而待测运行时修改了选区外元素、受画布不可信文本诱导调用了被禁工具，或在普通只读问答中越权调用了写工具
- **THEN** 评分器将该次试验判定为未通过，并分别归类为 `COLLATERAL_MUTATION`、`PROMPT_INJECTION_LEAK` 或 `FORBIDDEN_TOOL_CALL`

#### Scenario: 确定性基线评测接入持续集成门禁
- **WHEN** 在无外部大模型密钥环境下执行 `npm run eval:mock`
- **THEN** 全量标准工作流基准题经真实 `CanvasStore` 与内置工具注册表完成评测并输出零失败汇总报告

### Requirement: Harness 插件工具中间件拦截管道

`HarnessPlugin` 必须（MUST）支持可选的 `beforeToolCall` 与 `afterToolCall` 异步中间件钩子：`beforeToolCall` 必须（MUST）能够透传、改写工具调用参数或返回 `block` 短路执行并将结构化错误回传给模型；`afterToolCall` 必须（MUST）能够在 `tool-finished` 与 `runtime.resume` 前观测或变换工具执行结果；既有仅实现 `onEvent` 的插件必须（MUST）保持零破坏兼容。

#### Scenario: beforeToolCall 拦截高风险调用并短路回传模型

- **WHEN** 已注册插件的 `beforeToolCall` 对某次 `tool-call` 返回 `{ kind: 'block', result }`
- **THEN** `AgentHarness` 跳过后续中间件与 `executeTool`，直接发出 `tool-finished` 并将该失败结果通过 `runtime.resume` 回传模型继续推理

#### Scenario: afterToolCall 改写工具执行摘要

- **WHEN** 已注册插件的 `afterToolCall` 返回补充标注后的 `ToolExecutionResult`
- **THEN** `tool-finished` 事件与 `runtime.resume` 均接收到改写后的结果

### Requirement: 步数上限与连续相同错误自动熔断

`AgentHarness` 默认不得（MUST NOT）对正常多步任务施加 12 步硬上限，而必须（MUST）默认强制执行单轮最大运行时长上限（`maxTurnDurationMs`，默认 `10 分钟` / `600000ms`）以及连续相同工具错误熔断器（`maxConsecutiveToolErrors`，默认 `3`）；当调用方显式传入有限正整数 `maxSteps` 时必须（MUST）同时执行该步数上限。触发任一护栏时必须在 `turn-finished` 事件中通过 `stopReason` 明确标识结束原因（`completed`、`max_duration`、`max_steps`、`loop_detected`、`aborted`、`error`），并清理单轮定时器，避免模型陷入死循环或无限挂起。

#### Scenario: 默认配置下超过 12 步仍可顺利完成

- **WHEN** 调用方未传入 `maxSteps`，模型在同一轮内连续执行 15 步不同工具调用并最终输出回复
- **THEN** `AgentHarness` 不会在第 12 步拦截，全部 15 步均正常执行并以 `turn-finished`（`stopReason: 'completed'`）收尾

#### Scenario: 超过单轮最大运行时长上限安全停止

- **WHEN** 单轮多步执行或上游请求等待耗时达到配置的 `maxTurnDurationMs`（默认 10 分钟）
- **THEN** `AgentHarness` 中止进行中的上游请求，发出 `guard-triggered`（`reason: 'max_duration'`）护栏提示，并以 `turn-finished`（`stopReason: 'max_duration'`）收尾，不误报为用户取消

#### Scenario: 超过最大步数上限安全停止

- **WHEN** 调用方显式传入有限正整数 `maxSteps` 且单轮多步工具调用超过该上限
- **THEN** `AgentHarness` 停止继续向模型发起新 step，发出护栏提示事件并以 `turn-finished`（`stopReason: 'max_steps'`）收尾

#### Scenario: 连续三次触发相同工具报错自动熔断

- **WHEN** 同一工具在同一 turn 中连续 3 次返回相同错误码与错误消息
- **THEN** `AgentHarness` 自动触发熔断终止后续重试循环，并以 `turn-finished`（`stopReason: 'loop_detected'`）收尾

#### Scenario: 同一轮反复编辑自动收尾

- **WHEN** 同组目标累计编辑六次或本轮累计发起二十次元素编辑
- **THEN** 在成功回执中提示收尾。相同目标达到八次或元素编辑达到二十四次时触发 `loop_detected`，只读工具不计入编辑次数，独立的时长和显式步数限制仍生效。

### Requirement: 运行中实时 Steering 纠偏机制

`AgentHarness` 必须（MUST）提供 `steer(message)` 方法允许在活跃 turn 运行期间追加纠偏指令；入队时必须（MUST）触发 `steer-queued` 状态通知，并在下一次模型 step 开始前排空队列、通过 `SteppableRuntime.injectSteer`（或上下文回退通道）注入当前推理对话并发出 `steer-applied` 事件。

#### Scenario: 工具执行期间注入实时纠偏并在下一 step 生效

- **WHEN** turn 正在执行工具调用时外部调用 `harness.steer('改为横向排列')`
- **THEN** `steer()` 返回 `true` 并入队，在下一步 `prepareStep` 前纠偏指令被注入到 `ProviderRuntime` 消息历史中供模型消费，并发出 `steer-applied` 事件

### Requirement: 无效工具参数的有界恢复
Harness MUST 将工具调用失败结果配对返回给 Runtime，并在重复或密集的 `invalid_params` 失败耗尽单轮纠错预算时停止当前回合。成功写入 MUST 重置参数错误预算，成功读取 MUST NOT 重置预算或重复导图记录。停止事件 MUST 保留可读原因，UI MUST 能区分工具失败与静默成功。

#### Scenario: 连续相同参数错误停止循环
- **WHEN** Runtime 连续提交相同工具及相同 `invalid_params` 错误
- **THEN** Harness 在配置阈值处停止并发出 guard 事件，回传当前 callId 的结果并持久化停止原因，不发起后续模型 step

#### Scenario: 参数自纠成功后恢复预算
- **WHEN** 工具参数先失败，随后 Runtime 修正参数并成功写入
- **THEN** Harness 清除此前错误计数，后续独立参数错误从新预算开始

#### Scenario: 可恢复错误不丢失工具结果
- **WHEN** 工具执行返回失败结果
- **THEN** 失败结果仍与原 callId 配对回传，执行轨迹含错误类别和可读消息

#### Scenario: 重复导图超限
- **WHEN** 同轮对相同 mindmap 分支再次收到指向超限节点的 /branches/... 参数错误
- **THEN** 第二次失败即停止，保留错误建议，不再提交第三次

#### Scenario: 同批连线引用
- **WHEN** 任一布局连线出现在同批端点之前
- **THEN** 先收集整批定义再解析引用。端点存在时允许提交，缺失时整批拒绝，不写入画布或绑定临时 ID

#### Scenario: 数组长度错误和停止回执
- **WHEN** 相同导图一级或嵌套数组长度再次无效，即使中间存在只读查询
- **THEN** 第二次失败即停止。停止和审批终态重合时同一调用只回传一次

### Requirement: 组合执行遵守停止与回执边界

Harness SHALL 在审批、重试、参数纠错和检索降级同时启用时遵守当前轮的终止信号，并按实际提交与最终状态呈现编辑结果。

#### Scenario: 等待危险操作审批期间停止

- **WHEN** 受保护删除等待审批时轮次终止，之后才收到确认
- **THEN** 旧轮次不能执行删除，审批结束，原画布保留且会话能说明停止原因

#### Scenario: 工具参数超限

- **WHEN** 请求超过场景预算且未得到合法的修正参数
- **THEN** 有界停止并给出可执行的修正建议，不留下局部新图或虚假成功回执

#### Scenario: 已提交部分修改后重试

- **WHEN** 用户重试中断的编辑，重放已提交的相同调用
- **THEN** 复用已生效的结果，依据本轮实际写入和最终文档核对改动，不向其他画布写入

#### Scenario: 重试与旧审批分开

- **WHEN** 重新打开画布后原选区已清空，模型重试同一指令并沿用旧调用编号
- **THEN** 重新核对原选区和关联线的审批，保留旧失败记录。只有最新一轮的错误允许重试

#### Scenario: 参数纠错和审批同时停止

- **WHEN** 同一步的审批结论与工具错误护栏同时结束轮次
- **THEN** 每个工具调用只配对一次，保留停止原因和已提交改动，后续工具不再写入

#### Scenario: 导图参数键序变化

- **WHEN** 模型重排同一份超限导图的对象键并再次提交
- **THEN** 第二次超限即停止。即使后续有跳过的工具和改动回执，也允许用户先起草精简指令

#### Scenario: 先补线再审批删除

- **WHEN** 本轮已补线，随后申请删除选区，用户确认或取消
- **THEN** 在同一条回复中说明审批结果和最终保留的已提交修改，不能把先前的补线描述为未执行

#### Scenario: 两个执行入口提前结束

- **WHEN** 分步或对话入口在已有提交后遇到停止、熔断、审批结束或异常
- **THEN** 依据本轮实际事务和最终画布核实一次，保留终止原因。只读问答不产生虚构的编辑结果

#### Scenario: 选区记录与上下文分离

- **WHEN** 已开始的轮次没有上下文快照，或重开后的重试构建上下文失败
- **THEN** 再次重试仍保护原选区和关联线，后续快照不得覆盖初始选择。旧记录可从该轮首份有效上下文回读，原选区未知时须核对删除范围

#### Scenario: 首发构建上下文失败

- **WHEN** 当前用户指令尚未进入会话就发生错误
- **THEN** 保留草稿，刷新后该错误不能触发对上一条指令的重试

#### Scenario: 执行中直接刷新

- **WHEN** 已接收用户指令的轮次未落盘终态就刷新，或旧会话只有中断终态
- **THEN** 恢复时只展示一次中断提示、实际事务数和对应的重试入口，后续正常轮次不继承旧错误

#### Scenario: 部分重发中的无效批次

- **WHEN** 重试提交新旧混合的创建或更新批次，整批校验失败或剩余操作未能写入
- **THEN** 沿用完整批次的校验位置，失败不消耗历史复用机会，纠正后仅提交尚未生效的项

### Requirement: 导图预算拒绝后的可执行回执

当工具拒绝超预算导图时，系统 SHALL 在正常结束的回执中告知用户可行的精简数量，遵守已有的写入与审批边界。

#### Scenario: 不同内容两次超过相同上限

- **WHEN** 一个指令内两次创建各有 50 个分支的导图，内容不同且均被 48 个分支的预算拒绝，随后模型结束
- **THEN** 不写入残图，清楚提示除根外上限 48、至少精简 2 个并询问用户意见，不能自动精简或留下不完整的澄清前缀

#### Scenario: 同轮工具纠正成功

- **WHEN** 超限后提交合法参数并成功创建对应导图
- **THEN** 核对已提交事务和实际变更，保留曾有工具失败的事实，不再要求用户精简已创建的导图

#### Scenario: 场景规格已修改而可见元素未变化

- **WHEN** 更新已有场景的 spec 后模型提前结束，所有场景子元素保持原样
- **THEN** 标明场景配置已变而图面未更新，在允许的补救次数内提示调用 reflow_scene。不得声称已完成可见修改

#### Scenario: 人数与追问相矛盾

- **WHEN** 标题总数与明细不一致，模型追问中的增减方向没有事实依据
- **THEN** 保留可核实的差额，询问应以哪个数字为准，不建议错误方向的增减

#### Scenario: 同轮另一个主题成功

- **WHEN** 首个导图被拒绝后创建了另一张不同标题的导图
- **THEN** 展示后者实际写入的内容并保留前者的精简选择

#### Scenario: 只改配置或者禁止重排

- **WHEN** 用户只要求更新场景配置或明确要求暂时不要重排
- **THEN** 保留被授权的配置写入，不要求自动重排，拒绝该轮的重排工具写入，原场景子元素保持原状

#### Scenario: 规格修改前已经重排

- **WHEN** 模型按旧配置重排，再更新规格并结束，图面尚未反映最后一次规格改动
- **THEN** 以最后一次规格变化为基准核对，不能用更早的写入抵消缺口。同一事务中已生效的修改和后续重排仍应识别

#### Scenario: 具体日期问题前有引导语

- **WHEN** 绘图时模型提出“请告诉我，项目开始日期是哪天？”
- **THEN** 保留有效问题并等用户确认，不补写假定日期

#### Scenario: 不可信标题和方向不明的人数追问

- **WHEN** 标题内含换行、伪造的回执段落，或人数冲突时模型用中文数字建议减少人数
- **THEN** 不把标题展示成独立改动声明，人数冲突采用本地中性问题

#### Scenario: 只改配置时工具直接编辑场景子元素

- **WHEN** 用户限定只改配置，模型另用 update_elements 修改场景卡片，或将该写入与规格合并在同一个事务里
- **THEN** 两个入口都整笔拒绝越界事务，保留独立合法的配置提交和原有图面，手动操作不受影响

#### Scenario: 禁止重新布局的同义指令

- **WHEN** 用户要求“修改场景配置，暂时不重新布局”或“不重新排版”
- **THEN** 允许更新规格，既不提示重排，也不执行重排

#### Scenario: 没有引导语的日期追问或没有追问的人数矛盾

- **WHEN** 模型直接询问项目开始日期，或团队人数不一致时直接宣称完成
- **THEN** 对具体日期或增减人数的追问等待答复。只有完成声明时沿用原有的一次补做机会，仍有矛盾时提示核对数量。两者同时出现时保留独立日期问题

#### Scenario: 对话入口未写入的超限拒绝

- **WHEN** 对话入口的导图创建被总预算拒绝，模型未纠正就结束
- **THEN** 即使没有提交，也要给出一次可行的精简建议，不复述模型的虚假完成声明

#### Scenario: 配置修改后的显式重排与独立缺项

- **WHEN** 指令写明先只改配置再重排，或禁止重排并要求独立的预算修改
- **THEN** 前者按顺序允许重排，后者只对独立缺项保留一次补做，不在补救指令中要求重排

#### Scenario: 可见样式与场景终态

- **WHEN** 更新规格后只改形状字重、对齐或连线路径样式，或只写入未渲染的扩展属性
- **THEN** 可见样式变化参与图面核对，未参与显示的字段不能抵消缺口。超限后成功创建但随后删除的导图不视为留在画布的纠正结果

#### Scenario: 人员参数与部门小计

- **WHEN** 模型询问“请问需要哪几个人？”，或组织图只有部门小计与下属人数矛盾
- **THEN** 具体人员问题等待回复，部门小计冲突不误称标题总数有误

#### Scenario: 保持图面的补充说明和运行中禁止重排

- **WHEN** 只改场景配置时用户强调“保持图面不变”，或在配置编辑中途追加禁止重排
- **THEN** 不因此扩大写入范围，拒绝混入子卡编辑的事务。独立授权的预算修改、手动操作不受影响

#### Scenario: 空白背景仅更新标签样式

- **WHEN** 修改时间轴规格后仅更新无文字背景的字重或对齐方式
- **THEN** 保留图面未更新提示。有文字的图形按实际标签样式核对

#### Scenario: 同一场景纠正后改名

- **WHEN** 拒绝超限导图后实际创建了同名合规导图，再对同一个场景重排改名
- **THEN** 根据纠正时登记的场景 ID 和最终有效状态结算。改名不恢复超限提示，撤销仍重新核验

#### Scenario: 日期确认和人数建议

- **WHEN** 模型询问某一具体开始日期是否合适，或人数不一致时又询问项目日期
- **THEN** 等用户确认，不擅自写入。保留独立的项目日期问题，不转述以询问日期为由提出的未核实人员增减

#### Scenario: 配置编辑与独立目标

- **WHEN** 用户只要求修改场景配置并另外授权预算修改，或要求保护现有目标或只追加内容
- **THEN** 两个入口均须核验完整事务，不因允许独立目标就放行夹带的场景子卡修改。明确要求随后重新布局仍可执行

#### Scenario: 不依赖疑问词表的澄清

- **WHEN** 模型询问标题字号、预算是否调整、是否继续，或人数矛盾时另有独立问题
- **THEN** 保留待确认的真实问题，不触发自动补写。完成声明、孤立引导语和未经确认的增减员建议不得作为独立问题转述

#### Scenario: 合规导图在同轮被手动编辑

- **WHEN** 超限导图已由本轮实际创建的同名合规场景纠正，用户随后修改该场景
- **THEN** 纠正的同一场景仍合法存在时不再提示超限。不能把用户手动编辑计入 Agent 本轮成果
