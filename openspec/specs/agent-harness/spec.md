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
