# 设计文档：画布即主界面外壳与浮层「对话与审计」抽屉（#191）

## D1. 无首页启动与最近画布选择策略

- 删除 `LandingHero.tsx`、`started` 状态、`is-landing` 类名以及 `initialPrompt` / `initialImages` 落地页传参路径。
- 冷启动读取 `loadCanvasSessions()`：
  - 无任何本地会话时，新建一张「未命名画布」并直接进入画布工作台；
  - 已有多张画布时，按 `sortCanvasSessionsByRecency` 选取 `updatedAt` 最新的画布作为初始 `activeId`（若原 `activeId` 与最新画布时间戳并列最新，优先保留原 `activeId`）。
- 新建画布直接停留在新画布上；关闭或删除最后一张画布时，原地换上一张新的空白画布，不再跳转回首页，确认弹窗与菜单文案（`src/app/canvasDialogCopy.ts`）同步更新。

## D2. `WorkbenchShell` 布局外壳与四插槽契约

- 新增纯布局组件 `src/app/ui/WorkbenchShell.tsx`：
  - Props：`topbar`、`stage`、`secondaryView`、`commandBar`、`changeReceipt`、`healthCapsule`、`drawer`、`drawerOpen`、`drawerWidth`。
  - 四个插槽（`commandBar` / `changeReceipt` / `healthCapsule` / `drawer`）在未传入（`undefined` / `null` / `false` / `''`）时不渲染任何包裹容器或占位 DOM。
  - `.workspace-body` 设置 `position: relative` 并通过 CSS 变量 `--workbench-drawer-inset` 向底部工具岛与未来底部/顶部插槽传递抽屉占用宽度，使悬浮操作件在抽屉展开时自动居中于画布未被遮挡的区域。

## D3. 「对话与审计」浮层抽屉与持久化偏好

- 新增 `src/app/ui/WorkbenchDrawer.tsx`（抽屉外壳）与 `src/app/drawerPreference.ts`（持久化键 `ac::workbench::drawer-open::v1`）：
  - 抽屉默认收起（`false`），以 `position: absolute; top: 0; right: 0; bottom: 0; z-index: 35`（低于顶栏 `z-index: 40`）覆盖在画布右侧，展开/收起不改变 `.canvas-stage` 与画布 `<svg>` 的尺寸。
  - 仅用户主动开合抽屉（或点击需要呈现抽屉内容的入口，如侧栏 AI 协作/执行历史、体检修复、查看操作日志）时调用 `saveDrawerOpen` 持久化；进入/退出专注无界模式只修改内存态，不污染持久化偏好。
  - 视口安全区计算 `resolveSafeArea`（`src/app/viewportFit.ts`）与 `collectStageOccluders` 识别右侧浮层抽屉，避免自动跟随/居中定位把元素放到抽屉下方。

## D4. 顶栏精简与侧栏入口收敛

- 顶栏移除冗余面包屑，并把归因透镜开关从画布左上角缩放条移至顶栏（`data-testid="attribution-toggle-btn"`）；导出、主题与外观、专注模式在所有宽度下统一收进「更多画布操作」菜单（`canvas-more-popover`），对应浮层挂在「更多」按钮下方。
- 左侧栏 `Sidebar.tsx` 移除 `workspaceStarted` 分支，补齐「导入画布文件」（`sidebar-import-canvas-btn` / `sidebar-import-canvas-input`），支持 `.json` / `.repro.json` 导入并立即载入。
- Showcase 展示页（`?view=showcase` 与「更多」菜单入口）予以保留：它作为独立演示入口不干扰主工作台冷启动路径，退出后直接回到画布。
