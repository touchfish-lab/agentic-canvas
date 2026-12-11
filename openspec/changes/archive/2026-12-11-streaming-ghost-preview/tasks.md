# Tasks: streaming-ghost-preview

- [x] 1. 创建并严格校验 OpenSpec 变更 `streaming-ghost-preview`（proposal / design / specs / tasks）
- [x] 2. 实现容错增量 JSON 虚影解析器 `src/agent/harness/streamingGhostParser.ts`，覆盖 `create_elements` 与 `create_scene` 并忽略非创建类工具
- [x] 3. 扩展 `ProviderStreamEvent`、Anthropic 与 OpenAI 兼容适配器、`ProviderRuntime` 与 `MockRuntime`，发出并透传 `tool-call-args-delta`
- [x] 4. 扩展 `AgentHarness`（`HarnessEvent`）与 `useAgentHarness`（`streamingGhosts` 状态与收尾清理），并接入 `App.tsx`
- [x] 5. 在 `CanvasView.tsx` 新增 `streamingGhosts` 渲染层（40% 透明度虚线、`pointerEvents="none"`），并在 `src/canvas/export.ts` 中剔除该临时层
- [x] 6. 编写并验证增量 JSON 解析器单测、Anthropic/OpenAI 增量事件单测、5 段流式虚影生长与成功/失败/异常/停止/拒绝/并发/create_scene 收敛组件测试，以及真机 Playwright E2E（`e2e/specs/streaming-ghost-preview.spec.ts` / `@F4.12`）
- [x] 7. 运行全量本地门禁（`format:check` / `lint` / `typecheck` / `npm test` / `build` / `build:server` / `eval:mock` / `test:matrix` / `test:e2e` / `openspec validate --all --strict`）并提交 PR
