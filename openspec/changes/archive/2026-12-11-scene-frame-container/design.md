# 设计文档：Scene Frame 容器与归属边界（#199）

## D1. 复用既有数据模型，不改 shared

- `src/shared/element.ts:99` 的 `BaseElement.sceneId?: string` 与 `:124-132` 的 `SceneElement`（`template` / `spec` / `title` / `position` / `size`）已齐备；`src/canvas/layout/scene.ts:37-71` 的 `buildSceneElement` 用子元素包围盒算句柄几何，`:28-33` 的 `attachSceneId` 为子元素打归属。
- `src/tools/builtin/reflow-scene.ts:101-108` 只筛 `element.sceneId === sceneId` 作为 `oldChildren` 并整批替换，非归属元素只参与重叠冲突检查。解绑后节点自然不被重排移动，工具层零改动。
- `src/canvas/store.ts:40` 的 `BASE_PATCH_KEYS` 含 `'sceneId'`，`:295-305` 对补丁显式传 `undefined` 执行 `delete nextElement[key]`；`src/canvas/invariants.ts:94-97` 只允许字符串、`src/app/useCanvasUndo.ts:64-73` 的 `buildRestorePatch` 会用事务前快照恢复该字段，`src/canvas/collab/lww.ts:71-79,218-236,295-306` 把 `undefined` 作为字段级墓碑参与 `(hlc, actorId)` 全序。因此解绑选补丁「字段墓碑」，不选 `null`（不变量拒绝）或 delete+create 同 ID（级联删除连线、撤销顺序与 LWW 脑裂风险）。
- **可序列化哨兵**：`JSON.stringify` 会丢掉 `patch` 里的 `undefined` 键，协同广播 / 刷新重放后 `sceneId` 墓碑会丢失，单测实测对端仍认为节点归属场景。故用 `patch: { sceneId: '' }` 表达解绑：`store.ts` 的补丁应用把该空字符串与 `undefined` 同等处理为 `delete nextElement.sceneId`，`lww.ts` 的字段物化同样删除该键；空字符串可完整通过 JSON 事务流，`invariants.ts` 只在最终元素对象上执行（提交前已被 Store 删除键），不引入 `src/shared/` 改动。单测覆盖「JSON 往返 + LWW 重放不复活」。
- 最后一个子节点解绑后 `repairEmptyScenes`（`src/canvas/layout/scene.ts:82-109`）会在下次启动时按持久化 spec 重建，属于既有保护，v1 保留并记为已知边界。

## D2. Frame 的纯派生与渲染隔离

- `src/canvas/renderer/sceneFrame.ts` 提供 `SCENE_FRAME_PADDING` / `SCENE_FRAME_TITLE_HEIGHT`、`sceneFrameBox(scene, elements)`、`collectSceneFrames(elements)`、`isInsideFrame(frame, box)`、`sceneChildrenBox(elements, sceneId, excludedId?)`。包围盒只对 `sceneId === scene.id && type !== 'scene' && type !== 'connector'` 的子元素求并集并外扩 padding；排除 connector 是因其 `position/size` 只是端点投影，纳入会让 Frame 抖动。
- `SceneFrameLayer` 按 `collectSceneFrames(displayMap)` 渲染，使拖拽预览期间 Frame 随之更新；层内节点**绝不带 `data-element-id`**，避免污染 `g[data-element-id]` 计数、选中、框选与既有 E2E。边框与文字 `pointerEvents="none"`，标题栏与「重排」按钮独立捕获指针并 `stopPropagation`。
- 层放在背景 rect 之后、连线与节点之前；`src/canvas/export.ts` 的 `transientSelectors` 增补 `[data-layer="scene-frames"]`，导出内容与既有几何逐字节断言不变。
- 未传 `onReflowScene` 时（feed 视图内嵌画布）不渲染按钮，Frame 退化为只读装饰。

## D3. 一键重排接线

- `SceneFrameLayer` → `CanvasView` 新增 `onReflowScene?: (sceneId: string) => void` → `App.tsx` 主画布传 `onReflowScene={handleReflowScene}`（已存在，经 `basePanelDeps.executeTool` 调 `reflow_scene`）→ 一条 `origin: 'agent'` 事务替换归属子元素并更新句柄。
- 重叠冲突返回 `invalid_params` 是既有安全策略；`handleReflowScene` 对失败结果给出工作台 toast，不改事务结构。

## D4. 单事务解绑与整框平移

- `CanvasView.finishDrag` 的单节点 move 分支新增解绑判定：`drag.original.sceneId` 存在且由 **`snapshot.document.elements`**（不是会自我扩张的 `displayMap`）派生的 Frame 不再包含新位置包围盒时，调 `onSceneDetach({ id, position, sceneId })`，否则沿用 `onElementMove`。
- `App.tsx` 的 `handleSceneDetach` 用 `sceneChildrenBox` 重算剩余归属元素的包围盒，一次 `commitBatchUpdates` 提交 `{ elementId: id, patch: { position, sceneId: undefined } }` 与 `{ elementId: sceneId, patch: { position, size } }`；`commitBatchUpdates` 内部只构造一条 `buildUserUpdateTransaction`，撤销一次恢复归属与句柄，协同作为一条事务广播。
- 标题栏拖动采用独立 `frameDrag` state（不污染既有 `drag.preview` 语义）：`beginFrameDrag` 记录原始归属元素（含 connector 投影包围盒）与起点、设置 pointer capture；`handlePointerMove` 只按真实归属节点（排除陈旧 scene 句柄）夹取 delta 并把预览位置叠加到 `displayMap`；`finishFrameDrag` 做 stale 检查后一次调用 `onSceneFrameMove(moves)`，其中 moves 含全部归属子元素与场景句柄，`App.tsx` 传 `commitBatchMoves` 产生 1 条事务。
- `interactionDisabled` / 创建工具模式同样 gate `beginFrameDrag`；标题栏与按钮设 `suppressNextBlankClickRef` 与 `stopPropagation`，避免抬手后合成 click 清空选中或触发框选。

## D5. 旧用例、新冒烟与验收

- 既有「生成示例流程图」走 `create_elements`，不产生 `scene` 句柄，绝大多数 E2E 零影响；`create_scene` 指令相关用例与 `renderer.test.tsx` 的隐藏 scene 用例需确认 Frame 层不污染 `data-element-id` 与导出净化。
- 新增 `src/canvas/__tests__/scene-frame.test.tsx`（纯函数、渲染、解绑事务、撤销、LWW、导出净化、整框单事务）与 `e2e/specs/scene-frame.spec.ts`（`@F2.13`：Frame 包围全部场景元素；拖出 → 重排 → 坐标断言；Ctrl/Cmd+Z 恢复；标题栏整框平移与一次撤销回位），登记 `F2.13` 到功能追踪矩阵并同步文档计数 66/66。
- 真机 E2E 与全量 CI 一律交 PR 线上执行（本机不跑 E2E），本地只跑 `openspec validate --all --strict`、lint / format / typecheck / npm test / build / build:server / eval:mock / test:matrix。
