# Proposal: AgentHarness DSH 风格中间件、熔断护栏、实时 Steering 与批量删除保护

> 关联 Issue：#124

## Why

当前 `AgentHarness` 已拥有 step 级编排与事件插件（`onEvent`），但在真实多步工具协作中还存在四个可靠性与可控性缺口：
1. 插件只能被动观察事件，无法像 DeepSeek Harness 一样在工具执行前后通过 `beforeToolCall` / `afterToolCall` 组合拦截、校验或改写；
2. 真实模型在复杂画布上可能陷入重复调用报错或步数失控循环，缺少硬性 `maxSteps` 上限、连续相同错误熔断器与结构化 `stopReason`；
3. Agent 运行长任务期间输入框被完全锁死，用户无法中途插话纠偏（Steering），只能点击「停止」重头再来；
4. 未开启全局 Dry-Run 预览时，若模型一次性批量删除大量画布元素，容易造成意外破坏。

## What Changes

1. **DSH 风格可组合 Middleware 管道（`src/agent/harness/`）**
   - 扩展 `HarnessPlugin` 支持可选异步 `beforeToolCall`（改写 `call` 或短路返回 `block` 结果）与 `afterToolCall`（改写/标注工具执行结果），保持对现有纯 `onEvent` 插件的零破坏兼容。
2. **步数上限、连续相同错误熔断与 `stopReason`**
   - `AgentHarness` 默认实施 `maxSteps = 12` 与连续相同工具报错熔断（默认 `3` 次），触发时安全停止本轮循环并在 `turn-finished` 事件中携带 `stopReason`（`completed | aborted | max_steps | loop_detected | error`）。
3. **运行中实时 Steering（`harness.steer()` + `SteppableRuntime.injectSteer` + 面板插话）**
   - `AgentHarness` 新增 `steer(message)` 实时队列，运行中可入队并发出 `steer-queued`；在下一步模型调用前自动注入 `ProviderRuntime`（非 steppable runtime 回退注入 `<live_user_steering>` 上下文）并发出 `steer-applied`；
   - `AgentPanel` 在运行中保持输入框可编辑，允许用户直接输入纠偏指令并展示排队胶囊，同时保留红色「停止」按钮。
4. **批量删除自动保护（>= 3 元素轻量确认）**
   - `useAgentHarness` 在 `delete_elements` 目标数量 `>= 3` 时（即便 `previewMode === false`），自动复用轻量确认卡片并标记「批量删除保护」，拒绝则零删库，确认则原子落库。

## Non-Goals

- 不改动 `src/shared/` 任何公共类型；
- 不改变常规 1~2 个元素删除与正常单轮对话的无摩擦体验。
