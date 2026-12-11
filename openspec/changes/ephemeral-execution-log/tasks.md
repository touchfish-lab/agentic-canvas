## 1. 派生纯函数与单测

- [x] 1.1 在 `src/agent/panel/sessionView.ts` 实现 `summarizeEpisodeRecords`、`deriveLiveExecutionStatus`、`formatLiveExecutionStatus` 及对应类型导出
- [x] 1.2 为摘要计算（工具数 N、去重受影响元素数 M、失败判定、变更判定）与实时状态派生补充单元测试

## 2. 瞬态单行状态与按轮折叠组件

- [x] 2.1 在 `src/agent/panel/ExecutionLog.tsx` 实现 `LiveExecutionStatusRow` 与可折叠 `EpisodeExecutionGroup`（默认折叠、失败自动展开、点击 / Enter 切换、折叠态直接撤回并展示「已撤回」），并更新 `ExecutionLog` 复用该组件
- [x] 2.2 更新 `src/agent/panel/AgentPanel.tsx`：运行中活跃轮次只渲染单行 `exec-live-status`，完成后渲染 `EpisodeExecutionGroup`，移除重复的 `.sidebar-turn-footer` 撤回条
- [x] 2.3 更新 `src/agent/panel/CanvasCommandBar.tsx` 与 `src/app/App.tsx`：在统一指令栏上方同步展示运行中单行进度，且确保抽屉开/关任意状态下 DOM 中 `exec-live-status` 始终只有 1 个节点
- [x] 2.4 在 `src/app/styles/workbench.css` 补充单行运行状态条与按轮折叠摘要行样式

## 3. 测试与验收门禁

- [x] 3.1 新增组件单测覆盖：多步运行单行覆盖刷新、完成后摘要展开/收起、工具失败自动展开且错误码可见、折叠态直接点击「撤回此轮」后显示「已撤回」、会话刷新恢复后默认折叠（失败轮次除外）
- [x] 3.2 新增真机冒烟 E2E（`e2e/specs/ephemeral-execution-log.spec.ts`）并在 `e2e/helpers/feature-matrix.ts` 登记覆盖项
- [x] 3.3 更新与旧常驻展开形态冲突的既有单测与 E2E，并执行全量门禁校验（`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate`、Playwright E2E）
