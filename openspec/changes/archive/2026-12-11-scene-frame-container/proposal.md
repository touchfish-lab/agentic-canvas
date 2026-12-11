# Scene Frame 容器：框内一键重排，拖出即解绑（#199）

## 背景与问题

依据调研文档 §1.3 与总览 issue `#190`，`create_scene` 生成的结构化场景与手绘图形之间没有边界：重排会冲掉人工摆放，人工拖动又会破坏场景结构。当前 `SceneElement`（场景句柄）与 `BaseElement.sceneId`（归属字段）已经持久化，但渲染层完全不显示句柄，用户看不出哪些元素归布局引擎管理，也没有从容器层面重排、解绑与整体平移的入口。

## 目标与变更内容

- **轻量 Scene Frame 渲染层**：新增 `src/canvas/renderer/sceneFrame.ts` 纯派生层与 `SceneFrameLayer.tsx`，在 `CanvasView` 的独立 `data-layer="scene-frames"` 中为每个 `type === 'scene'` 句柄渲染标题、细边框与「重排」按钮（`scene-frame` / `scene-frame-reflow`）；包围盒由归属子元素实时派生，不写 Store、不带 `data-element-id`、不进入 SVG / PNG 导出。
- **框内一键重排**：按钮经 `CanvasView` 新增回调复用 `App.tsx` 既有 `handleReflowScene` → `reflow_scene` 工具；该工具只删除并重建 `sceneId === sceneId` 的归属元素，解绑节点落入 unrelated 集合不被移动。
- **拖出即解绑**：拖动归属节点在 pointerup 时按原始 Frame 包围盒判定；越界时把「新位置 + 可序列化 `sceneId` 空串墓碑 + 场景句柄包围盒更新」放进同一条用户归因事务，普通撤销可恢复归属，协同经字段级 LWW 同步。
- **标题栏整体平移**：新增独立的 frameDrag 手势，拖动标题栏时归属元素与场景句柄同步平移，一次 `commitBatchMoves` 产生 1 条事务；Frame 包围盒在渲染层随归属元素变化即时更新。
- **不改 `src/shared/`**：复用既有 `sceneId` / `SceneElement` / `BASE_PATCH_KEYS`，无需三人同意小 PR。

## 非目标（Non-goals）

- 不做 Frame 嵌套、不做把自由图元拖入 Frame 自动绑定、不改各场景排版算法；
- 不做多选拖出解绑 / 方向键微调 / 检查器改坐标的自动解绑（v1 只处理单节点拖出）、不改 feed 视图的只读内嵌画布；
- 不改 `src/shared/` 公共类型、Store / Undo / LWW 核心路径（仅在补丁应用与字段物化处归一化可序列化墓碑）；
- 最后一个子节点被解绑时 `repairEmptyScenes` 的既有自愈重建行为保留，作为 v1 已知边界。
