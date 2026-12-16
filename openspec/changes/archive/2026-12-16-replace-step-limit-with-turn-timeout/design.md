## Context

`AgentHarness` 原先同时具备 `maxSteps`（默认 12）与 `maxConsecutiveToolErrors`（默认 3）两道防线。实际使用中，正常多步创作常常超过 12 步但每次都在推进新进展；真正需要总预算兜底的是单轮总耗时（10 分钟），以及连续报错死循环（3 次相同错误立即熔断）。

## Goals / Non-Goals

- **Goals**：默认取消步数限制、默认启用单轮 10 分钟时长上限；无论超时发生在步间还是上游流式等待期间都能安全中止、明确给出 `max_duration` 提示并释放定时器。
- **Non-Goals**：
  - 不修改 `src/shared/` 契约；
  - 不删除 `maxSteps` 可选参数（保留向后兼容与定向评测/测试覆写能力）；
  - 不改变 `maxConsecutiveToolErrors = 3` 熔断规则。

## Decisions

1. **双通道超时检测**：
   - `runTurn` 启动时记录 `startedAt = Date.now()` 并注册 `setTimeout(..., maxTurnDurationMs)`，回调将 `turnState.timedOut = true` 后调用 `controller.abort()`，确保即使上游 HTTP 请求长期挂起也能准时中止；
   - 步间与工具调用前后同时检查 `turnState.timedOut || Date.now() - turnState.startedAt >= maxTurnDurationMs`，覆盖同步快步与假时钟场景；
   - `finally` 中无条件 `clearTimeout`，杜绝定时器泄漏。
2. **区分超时与用户手动取消**：
   - 用户调用 `stop()` 仅触发 `controller.abort()`（`timedOut === false`），保持 `turn-aborted` / `aborted`；
   - 定时器或耗时检测触发的退出（`timedOut === true`）统一走 `guard-triggered('max_duration')` → `steer-dropped('max_duration')` → `turn-finished('max_duration')`，并由 `useAgentHarness` 展示可读提示与收敛运行中工具态。

## Risks / Trade-offs

- **同步工具执行中超时**：不在工具写 `CanvasStore` 中途强杀，而是在工具返回后立即按 `max_duration` 终止下一 step，保证画布事务完整性。
