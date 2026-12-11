# 任务清单（#199 scene-frame-container）

## 1. OpenSpec 工件与纯派生层

- [x] 1.1 建立 `openspec/changes/scene-frame-container` 四件工件与 scene-layout / scene-editing / canvas-rendering 四份 delta spec（含 workbench-ui 计数同步），`openspec validate` 通过
- [x] 1.2 新增 `src/canvas/renderer/sceneFrame.ts`：包围盒、Frame 收集、边界判定、剩余子节点句柄几何纯函数

## 2. Frame 渲染与一键重排

- [x] 2.1 新增 `SceneFrameLayer.tsx`，渲染标题 / 细边框 / 重排按钮且不带 `data-element-id`
- [x] 2.2 `CanvasView.tsx` 增补 `data-layer="scene-frames"` 与 `onReflowScene` prop；`export.ts` 净化该层
- [x] 2.3 `App.tsx` 主画布把 `handleReflowScene` 接到渲染层，失败时给出工作台 toast

## 3. 解绑与整框平移的单事务手势

- [x] 3.1 `CanvasView.finishDrag` 用 `snapshot.document.elements` 判定拖出边界并上报 `onSceneDetach`
- [x] 3.2 `App.tsx` 新增 `handleSceneDetach`，一次 `commitBatchUpdates` 提交位置 + `可序列化 sceneId 墓碑` + 句柄包围盒
- [x] 3.3 `CanvasView` 独立 `frameDrag` 手势与 `onSceneFrameMove`，`App.tsx` 复用 `commitBatchMoves` 保证 1 条事务

## 4. 测试、矩阵与全量门禁

- [x] 4.1 新增 `src/canvas/__tests__/scene-frame.test.tsx`（纯函数 / 渲染 / 解绑 / 撤销 / LWW / 导出 / 单事务）
- [x] 4.2 新增 `e2e/specs/scene-frame.spec.ts`（`@F2.13`），登记功能追踪矩阵 65/65 并同步文档计数
- [x] 4.3 本地全量门禁通过，全量 Playwright E2E 交由 PR CI 验证
