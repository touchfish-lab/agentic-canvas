## 1. OpenSpec 变更与下线旧预览开关

- [x] 1.1 创建 `auto-apply-change-receipt` OpenSpec 变更（`agent-panel` / `canvas-rendering`）并校验通过
- [x] 1.2 移除 `modelConfigPreference.ts` 中的 `dryRunPreview`、`SettingsDrawer.tsx` 中的开关、`AgentPanel.tsx` 与 `CanvasCommandBar.tsx` 中的应用方式开关及 `dryrun-approval-card`，并收窄 `useAgentHarness.ts` 仅拦截批量删除

## 2. 原地改动回执与撤回保留

- [x] 2.1 新建 `src/app/ui/ChangeReceipt.tsx` 并挂载到 `WorkbenchShell` 的 `changeReceipt` 插槽，支持视口内外定位、平移定位、一键撤回此轮、点击详情展开抽屉并滚动到对应轮次，以及下次画布操作/新轮次自动收起
- [x] 2.2 在 `CanvasView.tsx` 新增 `data-layer="change-receipt-glow"` 瞬态发光层（新增绿/修改橙/删除红约 3s 淡出），并在 `src/canvas/export.ts` 导出净化中剔除
- [x] 2.3 优化 `useCanvasUndo.ts` 的 `buildEpisodeRevertPlan`，确保撤回仅修改既有元素的轮次时完整保留人工对卡片文字等其它字段的后续编辑

## 3. 原地批量删除拦截

- [x] 3.1 精简 `CanvasView.tsx` 的 `data-layer="dry-run-preview"` 为待删非连线元素并集红色虚线框
- [x] 3.2 在 `App.tsx` 实现红框旁原地 `delete-guard`（「将删除 N 个元素 · 级联 M 条连线」+「确认删除」「取消」），补齐捕获阶段 `Enter` / `Esc` 优先级及可编辑焦点保护

## 4. 测试清理、新增与验收

- [x] 4.1 删除或改写冲突的旧单测与 E2E，同步更新 `e2e/helpers/feature-matrix.ts`
- [x] 4.2 新增 `ChangeReceipt.test.tsx` 单测与 `e2e/specs/auto-apply-change-receipt.spec.ts` 两条冒烟 E2E 用例，确认全仓 `dryRunPreview` / `dryrun-approval-card` 检索为 0 且全量校验通过
