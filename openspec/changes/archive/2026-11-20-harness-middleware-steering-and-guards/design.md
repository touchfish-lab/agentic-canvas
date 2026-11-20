# Design: harness-middleware-steering-and-guards

## 1. Middleware 瀑布流（`src/agent/harness/middleware.ts`）

- 扩展 `HarnessPlugin` 接口（保持向后兼容）：
  ```ts
  export interface HarnessPlugin {
    readonly name: string
    onEvent?(event: HarnessEvent): void
    beforeToolCall?(ctx: BeforeToolCallContext): Promise<BeforeToolCallDecision | void> | BeforeToolCallDecision | void
    afterToolCall?(ctx: AfterToolCallContext): Promise<ToolExecutionResult | void> | ToolExecutionResult | void
  }
  ```
- 工具调用统一经过 `runBeforeToolCallWaterfall(plugins, ctx)`：
  - 按注册顺序依次执行，支持改写 `call` 并向下透传；
  - 任一中间件返回 `{ kind: 'block', result }` 立即短路，不执行后续中间件与 `executeTool`，并将该结构化失败结果交还给模型自纠；
  - 单个中间件抛错不会让整轮崩溃，而是安全降级并继续主链。
- 工具执行完成后经过 `runAfterToolCallWaterfall(plugins, ctx)`，支持统一观测、补充摘要或清洗输出，再发出 `tool-finished` 与 `runtime.resume(...)`。
- 既有的 `guardToolCall` 策略门禁在 `AgentHarness` 中仍首先生效（或作为内置最前置检查），确保现有场景路由门禁 100% 行为一致。

## 2. 步数上限与连续相同错误熔断

- 新增 `HarnessStopReason = 'completed' | 'aborted' | 'max_steps' | 'loop_detected' | 'error'`，附加在 `turn-finished` 事件的可选字段 `stopReason` 上。
- `AgentHarnessDeps` 新增：
  - `maxSteps?: number`（默认 `12`）
  - `maxConsecutiveToolErrors?: number`（默认 `3`）
- 熔断判定：
  - 为每次失败工具执行计算错误签名 `${call.toolName}:${result.code}:${result.message.trim()}`；
  - 工具成功或出现不同签名时清零计数；同一签名连续出现达到 `maxConsecutiveToolErrors` 时，停止继续向模型发起下一 step，发出一条清晰的可读状态说明（`text-delta` / `text-done` 或 `guard-triggered` 事件供 UI 醒目提示），随后以 `stopReason: 'loop_detected'` 结束 turn。
- 步数上限：
  - `runStepTurn` 在 `step > maxSteps`（以及 legacy `converse` 工具调用计数超过 `maxSteps`）时安全中断循环，发出 `guard-triggered` 提示并以 `stopReason: 'max_steps'` 结束 turn。

## 3. 运行中实时 Steering

- `SteppableRuntime` 新增可选 `injectSteer?(text: string): void`，`ProviderRuntime` 将其作为 `{ role: 'user', content: \`[用户实时纠偏] ${text}\` }` 追加到当前 turn 的 `messages` 末尾，在下一次 `prepareStep` 时自然参与推理与上下文预算规划。
- `AgentHarness.steer(raw: string): boolean`：
  - 仅在 `activeTurn !== null` 且 `raw.trim() !== ''` 时入队，立即通过 `onEvent` 广播 `{ kind: 'steer-queued', turnId, text }`（由于生成器可能在等待 `await executeTool` 或流块，UI 通过实时监听插件或 `onSteerEvent` 立即感知排队状态！）；
  - 在每次工具执行后 / 下一个 step `prepareStep` 前，集中排空 `steerQueue`，调用 `runtime.injectSteer(text)`（若 runtime 无 `injectSteer`，则将 `<live_user_steering>` 拼入 `updateContext`）并发出 `{ kind: 'steer-applied', turnId, text }`。
- `AgentPanel` 与 `useAgentHarness`：
  - 运行中输入框不再禁用（仅 `locked` 跨标签页失锁时禁用），用户输入内容并按 Enter 或点击「发送纠偏」即调用 `steer(text)`；
  - 输入区上方实时展示排队中的纠偏胶囊（`待生效纠偏：...`），同时保留醒目的红色「停止」按钮。

## 4. 批量删除保护（>= 3 元素自动轻量确认）

- 常量 `DESTRUCTIVE_DELETE_THRESHOLD = 3`（导出自 `src/agent/harness/middleware.ts`）。
- 在 `useAgentHarness` 的 `executeWithOptionalPreview` 中：
  - 若 `previewMode` 关闭，但 `call.toolName === 'delete_elements'` 且目标 `elementIds` 数量（或 `dryRunTool` 返回的 `plan.deletes.length`）`>= 3` 时，自动弹出 `pendingApproval`（附带 `reason: 'destructive-delete'` 与 `reasonLabel: '批量删除保护：即将删除 N 个元素'`）；
  - 用户点击「拒绝并调整」则不执行任何删除并返回拒绝原因给模型；点击「确认应用到画布」则原子执行删除；
  - 删除 `1~2` 个元素时在非预览模式下直接执行，不增加多余弹窗打断。
