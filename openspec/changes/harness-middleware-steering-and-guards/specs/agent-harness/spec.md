## ADDED Requirements

### Requirement: Harness 插件工具中间件拦截管道

`HarnessPlugin` 必须（MUST）支持可选的 `beforeToolCall` 与 `afterToolCall` 异步中间件钩子：`beforeToolCall` 必须（MUST）能够透传、改写工具调用参数或返回 `block` 短路执行并将结构化错误回传给模型；`afterToolCall` 必须（MUST）能够在 `tool-finished` 与 `runtime.resume` 前观测或变换工具执行结果；既有仅实现 `onEvent` 的插件必须（MUST）保持零破坏兼容。

#### Scenario: beforeToolCall 拦截高风险调用并短路回传模型

- **WHEN** 已注册插件的 `beforeToolCall` 对某次 `tool-call` 返回 `{ kind: 'block', result }`
- **THEN** `AgentHarness` 跳过后续中间件与 `executeTool`，直接发出 `tool-finished` 并将该失败结果通过 `runtime.resume` 回传模型继续推理

#### Scenario: afterToolCall 改写工具执行摘要

- **WHEN** 已注册插件的 `afterToolCall` 返回补充标注后的 `ToolExecutionResult`
- **THEN** `tool-finished` 事件与 `runtime.resume` 均接收到改写后的结果

### Requirement: 步数上限与连续相同错误自动熔断

`AgentHarness` 必须（MUST）强制执行单轮最大步数上限（`maxSteps`，默认 `12`）以及连续相同工具错误熔断器（`maxConsecutiveToolErrors`，默认 `3`），并在 `turn-finished` 事件中通过 `stopReason` 明确标识结束原因（`completed`、`max_steps`、`loop_detected` 等），避免模型陷入死循环或无限消耗额度。

#### Scenario: 超过最大步数上限安全停止

- **WHEN** 单轮多步工具调用超过配置的 `maxSteps` 步数上限
- **THEN** `AgentHarness` 停止继续向模型发起新 step，发出护栏提示事件并以 `turn-finished`（`stopReason: 'max_steps'`）收尾

#### Scenario: 连续三次触发相同工具报错自动熔断

- **WHEN** 同一工具在同一 turn 中连续 3 次返回相同错误码与错误消息
- **THEN** `AgentHarness` 自动触发熔断终止后续重试循环，并以 `turn-finished`（`stopReason: 'loop_detected'`）收尾

### Requirement: 运行中实时 Steering 纠偏机制

`AgentHarness` 必须（MUST）提供 `steer(message)` 方法允许在活跃 turn 运行期间追加纠偏指令；入队时必须（MUST）触发 `steer-queued` 状态通知，并在下一次模型 step 开始前排空队列、通过 `SteppableRuntime.injectSteer`（或上下文回退通道）注入当前推理对话并发出 `steer-applied` 事件。

#### Scenario: 工具执行期间注入实时纠偏并在下一 step 生效

- **WHEN** turn 正在执行工具调用时外部调用 `harness.steer('改为横向排列')`
- **THEN** `steer()` 返回 `true` 并入队，在下一步 `prepareStep` 前纠偏指令被注入到 `ProviderRuntime` 消息历史中供模型消费，并发出 `steer-applied` 事件
