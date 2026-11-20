# 任务清单：harness-middleware-steering-and-guards

> 关联 Issue：#124 · 负责人：`SummerOneTwo`

## 1. OpenSpec 规格与 Harness 中间件 / 护栏内核

- [x] 1.1 创建 `harness-middleware-steering-and-guards` OpenSpec 工件并通过严格校验
- [x] 1.2 新增 `src/agent/harness/middleware.ts`，扩展 `src/agent/harness/types.ts` 定义 `beforeToolCall` / `afterToolCall`、`HarnessStopReason`、`guard-triggered` 与 `steer-queued` / `steer-applied` 事件
- [x] 1.3 升级 `src/agent/harness/harness.ts` 与 `src/agent/runtime/step-runtime.ts` / `src/agent/runtime/providers/runtime.ts`，落地中间件瀑布流、`maxSteps` 步数上限、连续相同错误熔断与运行中实时 `steer()` 注入

## 2. 面板实时 Steering 交互与批量删除自动保护

- [x] 2.1 升级 `src/agent/panel/types.ts` 与 `src/agent/panel/useAgentHarness.ts`：暴露 `steer` / `pendingSteers` / `lastStopReason`，并在非预览模式下为 `delete_elements`（>= 3 个元素）自动触发轻量「批量删除保护」确认卡
- [x] 2.2 升级 `src/agent/panel/AgentPanel.tsx` 与 `src/app/styles/workbench.css`：运行中输入框保持可用支持实时发送纠偏与排队胶囊展示，呈现护栏提示与批量删除保护标题

## 3. 测试覆盖与全量门禁验收

- [x] 3.1 新增 `src/agent/harness/__tests__/middleware-steering-guards.test.ts` 与 `src/agent/panel/__tests__/steering-and-delete-guard.test.tsx`，覆盖中间件拦截/改写、`maxSteps`、循环熔断、实时 Steering 与批量删除自动保护
- [x] 3.2 通过 `lint`、`format:check`、`typecheck`、`npm test`、`eval:mock`、`test:matrix`、`test:e2e` 与 `openspec validate --all --strict`，确认 `src/shared/` 零改动并通过 `gh` 提交 PR
