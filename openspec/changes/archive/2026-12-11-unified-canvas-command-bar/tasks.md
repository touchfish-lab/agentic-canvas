# 任务清单（#192 unified-canvas-command-bar）

## 1. 示例模板与上下文胶囊基础能力

- [x] 1.1 在 `src/app/templates.ts` 新增 `createFlawedOrderFlowSample()`，构造含 `isolated-node`、`overlapping-nodes`、`empty-shape` 三类瑕疵的订单状态流
- [x] 1.2 扩展 `src/agent/panel/ContextChipsRail`（`ContextComposerBar.tsx`），支持自动选区 Chip 与手动 `@` 提及 Chip 区分展示及独立移除

## 2. 统一画布指令栏与选区工具条 / 抽屉重构

- [x] 2.1 新增 `src/agent/panel/CanvasCommandBar.tsx`，实现破冰卡（`command-bar-launcher`）、底部常驻（`command-bar-docked`）、选区跟随 Chip、快捷动作胶囊、粘贴转图前缀拼接、`+` / `@` / `/` 上下文与审批卡片
- [x] 2.2 删除 `src/app/ui/SelectionToolbar.tsx` 与 `src/app/ui/selectionToolbarLayout.ts` 中独立的就地 AI 气泡与 `inlineAi` 收纳级，AI 按钮改为聚焦统一指令栏
- [x] 2.3 将 `src/agent/panel/AgentPanel.tsx` 的 `variant="sidebar"` 改为只读展示（移除抽屉内输入框），并调整 `src/app/App.tsx` 挂载 `CanvasCommandBar` 到 `WorkbenchShell.commandBar`、移除旧 `.canvas-empty`、按需挂载全屏对话视图、左侧竖排 `FloatingToolbar` 与样式完善

## 3. 测试、冒烟 E2E 与全量门禁

- [x] 3.1 新增单测覆盖 `createFlawedOrderFlowSample()` 体检三类问题、选区自动 Chip 与手动 `@` Chip 同步/保留、提交上下文包含全部选区引用、唯一 Agent 输入框与无独立就地 AI 气泡
- [x] 3.2 新增真机 E2E 冒烟用例 `e2e/specs/unified-canvas-command-bar.spec.ts`，验证破冰卡 ↔ 底部常驻切换、唯一 textarea、粘贴建图、框选 3 元素自动 Chip 与上下文提交、取消选择保留手动 `@` Chip、打开订单示例
- [x] 3.3 更新/清理与旧右侧输入框及独立就地 AI 气泡冲突的既有单测与 E2E，并同步 `e2e/helpers/workbench.ts` 与 `e2e/helpers/feature-matrix.ts`
- [x] 3.4 通过本地全量门禁（`openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix` 及受影响 Playwright E2E）
