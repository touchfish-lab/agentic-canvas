## 1. 画布渲染与场景框修复 (#285)

- [x] 1.1 `ElementView.tsx` 对场景内 `TextElement` 启用 `constrainToNode` 消除低缩放文字重叠，补充单测
- [x] 1.2 `CanvasView.tsx` 对流式虚影文字按框宽截断并添加 SVG `<clipPath>` 裁剪，补充单测
- [x] 1.3 `SceneFrameLayer.tsx`、`CanvasView.tsx`、`App.tsx` 增加场景框「编辑」入口直达 `SceneEditor`，补充单测

## 2. 全量验证

- [x] 2.1 通过全量本地校验（`eslint` / `prettier` / `typecheck` / `test` / `build` / `build:server` / `eval:mock` / `test:matrix` / `openspec validate`）
