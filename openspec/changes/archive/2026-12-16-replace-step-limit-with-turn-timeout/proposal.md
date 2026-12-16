## Why

当前 `AgentHarness` 默认写死了单轮最多 `12` 步（`DEFAULT_MAX_STEPS = 12`）。在多轮联网调研、分批建图、体检修复与实时纠偏等正常复杂画布任务中，合法执行很容易超过 12 步而被拦腰截断；同时系统已有连续相同工具错误 3 次自动熔断器（`maxConsecutiveToolErrors = 3`）和手动停止能力。用户期望移除默认步数限制，改用单轮 **10 分钟运行时长上限** 兜底（#319）。

## What Changes

- 移除默认 12 步截断：未显式传入 `maxSteps` 时不再限制单轮推理/工具步数（`DEFAULT_MAX_STEPS = Infinity`）；显式传入有限正整数 `maxSteps` 时保持原有 `max_steps` 拦截语义以兼容既有单测与无头评测。
- 新增单轮默认 **10 分钟运行时长上限**（`DEFAULT_MAX_TURN_DURATION_MS = 10 * 60 * 1000`），可通过 `maxTurnDurationMs` 覆盖或传 `Infinity` 关闭。
- 在 `AgentHarness` 中维护单轮墙钟定时器与步间耗时检查：超时触发 `AbortController` 中止卡住的上游请求，发出 `guard-triggered`（`reason: 'max_duration'`）、`steer-dropped`（`reason: 'max_duration'`）与 `turn-finished`（`stopReason: 'max_duration'`），并在 `finally` 中清理定时器。
- 在 `AgentPanelDeps` 与 `useAgentHarness` 透传 `maxTurnDurationMs`，并在 `max_duration` 收尾时清理未完成工具状态。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-harness`: 移除默认 12 步上限，改为默认单轮 10 分钟运行时长上限（`maxTurnDurationMs`，`stopReason: 'max_duration'`），保留连续相同工具错误熔断与可选显式 `maxSteps` 覆盖。

## Impact

- 影响文件：`src/agent/harness/{middleware,types,harness,index}.ts`、`src/agent/panel/{types,useAgentHarness}.ts`、`src/agent/harness/__tests__/middleware-steering-guards.test.ts`。
- 不修改 `src/shared/`，不破坏任何既有 `maxSteps` 显式覆盖测试与无头评测。
