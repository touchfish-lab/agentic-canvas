## MODIFIED Requirements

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
