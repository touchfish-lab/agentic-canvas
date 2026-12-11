# 任务清单（#191 canvas-first-shell）

## 1. 外壳、抽屉与偏好模块拆分

- [x] 1.1 新增 `src/app/drawerPreference.ts`，持久化「对话与审计」抽屉展开偏好（默认收起，损坏/不可用存储安全回落）
- [x] 1.2 新增 `src/app/ui/WorkbenchShell.tsx`，暴露 `commandBar` / `changeReceipt` / `healthCapsule` / `drawer` 四个可选插槽，未传入时不渲染占位 DOM
- [x] 1.3 新增 `src/app/ui/WorkbenchDrawer.tsx`，承载浮层「对话与审计」抽屉外壳（调宽把手、三标签栏与收起按钮）

## 2. 移除首页、重构顶栏与侧栏

- [x] 2.1 删除 `src/app/ui/LandingHero.tsx` 与 `src/app/App.tsx` 中的 `started` / `is-landing` 落地态分支，冷启动直接打开最近更新的画布（无画布时新建空白画布）
- [x] 2.2 在 `src/app/ui/Sidebar.tsx` 补齐「导入画布文件」入口并移除首页态 `workspaceStarted` 分支
- [x] 2.3 精简顶栏（画布名 · 归因透镜开关 · 协同 · 抽屉开关），将导出 / 主题 / 专注收进「更多」菜单；同步更新 `src/app/canvasDialogCopy.ts`、`src/app/viewportFit.ts`、`src/app/styles.css` 与 `src/app/styles/workbench.css`

## 3. 测试更新、冷启动冒烟与全量门禁

- [x] 3.1 删除纯首页冲突单测与 E2E（`landing-blank-entry-dedupe.test.tsx`、`issue-162-landing-blank-entry.spec.ts`），新增 `src/app/__tests__/canvas-first-shell.test.tsx` 与 `e2e/specs/canvas-first-shell.spec.ts`
- [x] 3.2 更新其余受首页/抽屉默认态/顶栏收纳影响的单元测试与真机 E2E 用例，并同步 `e2e/helpers/feature-matrix.ts`
- [x] 3.3 本地全量门禁（`openspec validate --all --strict`、`lint`、`format:check`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`）与受影响 E2E 专项回归通过，全量 E2E 交由 PR CI 验证
