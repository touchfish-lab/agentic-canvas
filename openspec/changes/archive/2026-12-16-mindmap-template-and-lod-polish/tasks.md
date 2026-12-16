# Tasks: mindmap-template-and-lod-polish

- [x] 1.1 在 `src/canvas/layout/types.ts`、`validate.ts` 与 `scene.ts` 中新增 `mindmap` 模板类型、递归分支校验器与布局分发
- [x] 1.2 实现 `src/canvas/layout/mindmap.ts` 通用思维导图布局引擎（双翼放射 / 向右展开、多层级节点、自适应文本高度与协调配色）
- [x] 1.3 在 `src/canvas/renderer/connectorPath.ts` 与 `ElementView.tsx` 中支持 `pathStyle: 'bezier'` 平滑三次贝塞尔连线渲染与中点计算
- [x] 2.1 修复 `src/canvas/layout/productMindmap.ts` 右侧参数卡高度自适应、多行文本高度与视觉配色（保持既有单测与 E2E 拖拽留空区兼容）
- [x] 2.2 在 `src/canvas/renderer/lod.ts` 中将 `LOD_NEAR_SCALE` 调优至 `0.65`、`LOD_SUMMARY_MAX_CHARS` 调优至 `36`
- [x] 3.1 同步接入 `create_scene`、`reflow_scene`（含 `validateSceneLayout` 校验）、`scene-routing`、`renderCanvasContext`、`mock-planner` 与 `SceneEditor`（`streamingGhostParser` 已原生支持 `title`/`root`/`branches` 场景虚影解析并补回归验证）
- [x] 3.2 更新评测用例 `evals/cases/w1-generation.ts`、`e2e/specs/semantic-zoom-lod.spec.ts` 及全部受影响单测，并新增 `mindmap` 布局与贝塞尔连线单元测试
- [x] 4.1 运行全部本地校验门禁（`lint` / `format:check` / `typecheck` / `test` / `build` / `build:server` / `eval:mock` / `test:matrix` / `openspec validate --all --strict`）并在浏览器实测新版思维导图效果
- [x] 5.1 解除 `guardSceneRouting` 对 `create_elements` 的硬拦截，切换为「创意自由 + 快捷模板」双轨路由并更新系统提示词与单测
- [x] 5.2 实现 `src/tools/builtin/create-elements-layout.ts`（文本自适应尺寸、四类声明式图布局 `layered-lr` / `layered-tb` / `radial` / `grid` 与批内/存量防重叠推开）并接入 `create_elements`
- [x] 5.3 补齐自由建图布局与避让单元测试，运行完整 `npm test` 及全部本地门禁并在浏览器实测 AI 自由画图效果
