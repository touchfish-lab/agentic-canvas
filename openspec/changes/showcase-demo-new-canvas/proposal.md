# Proposal: 展示页「加载系统架构图演示」新建演示画布并清理地址栏（showcase-demo-new-canvas）

## 为什么做

来源：2026-12-05 产品体验巡查（`main@8b50119`，Mock 模式），GitHub Issue: #151。

- 展示页的「加载系统架构图演示 →」只在当前画布为空时写入模板；画布非空时它只是关闭展示页、切回画布视图，既不加载内容也没有任何提示——按钮没有做到它说的事。
- 通过 `?view=showcase` 进入展示页后，无论以哪种方式退出，地址栏仍然是 `?view=showcase`，此时刷新会再次回到展示页——地址栏与实际所在的页面对不上。

目标：按钮做到它说的事；离开展示页后地址栏与实际所在页面一致。

## 改动范围

1. **`src/app/App.tsx`**
   - `handleStartDemoFromShowcase`：不论当前画布是否为空，都新建名为「系统架构图演示」的画布、写入模板并打开；原画布留在左侧「最近画布」里且内容不变。协同模式下写入模板前先切到演示画布自己的房间。
   - 加载后请求工作台做一次「适应」（复用 #146 的 `handleFitViewport`），并弹出一次全局轻提示。
   - 离开展示页的三条路径（`handleEnterFromShowcase`、`handleStartDemoFromShowcase`、`onExitShowcase`）统一经 `closeShowcase` 清掉地址栏里的 `view=showcase`。
   - `WorkspaceShell` 新增 `viewportFitRequest` / `onViewportFitHandled` 两个属性，用于在工作台挂载后执行这一次「适应」。
2. **`src/app/showcaseQuery.ts`（新增）**：展示页地址参数的读取（`readShowcaseFromQuery`，自 `App.tsx` 原样迁出）与清理（`stripShowcaseViewParam` / `clearShowcaseViewParam`）。
3. **测试**：`src/app/__tests__/showcase-demo-canvas.test.tsx`、`src/app/__tests__/showcaseQuery.test.ts`，以及 `@F9.9` 真机用例 `e2e/specs/f9-ux-audit/issue-151-showcase-demo-canvas.spec.ts`；功能点矩阵登记 `F9.9`（`e2e/helpers/feature-matrix.ts` 仅新增一行）。

## 非目标（Non-goals）

- 不改展示页的其它文案与布局（见 #150）；`src/app/ui/ShowcaseView.tsx` 实际无需改动（轻提示出现在工作台里，文案与触发都在 `App.tsx`）。
- 不改模板内容本身（`src/app/templates.ts`）。
- 不改 `src/shared/`、既有 `data-testid` 与按钮文案；`@F2.9` 既有断言（选主题直达、往返不丢画布）保持不变。
- 不处理地址指定共享房间（`?room=`）时多画布会话与协同房间的既有关系（见 `design.md` 第 6 节）。

## 关联

- GitHub Issue: #151
- 增量规格：`specs/workbench-ui/spec.md`（MODIFIED：独立炫彩产品展示页（Showcase））
- 相关 change：`content-fit-and-viewport-follow`（#146，按内容适配）、`user-facing-copy-cleanup`（#150，展示页文案）
