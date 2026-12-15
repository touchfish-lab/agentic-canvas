## Why

#285 · 真实画布探索测试暴露出 3 处画布渲染与场景编辑入口问题：
1. 极低缩放（`< 35%`，如 `27%`）下场景内密集文本行（如 `参数速览` 卡）因未启用 `constrainToNode` 被 `lodLabelScale` 放大 2~2.5 倍，导致纵横严重重叠。
2. 流式生长虚影 `renderStreamingGhostNode` 固定按 24 字符截断且无裁剪，窄单元格虚影文字横向溢出虚线框。
3. 画布 `SceneFrameLayer` 标题栏仅提供「重排」，缺少直达 `SceneEditor` 的「编辑」入口。

## What Changes

- `ElementView.tsx`：`TextElementView` 对 `element.sceneId !== undefined` 的场景内文本传入 `constrainToNode`，约束远景 LOD 盒尺寸不越界。
- `CanvasView.tsx`：`renderStreamingGhostNode` 按虚影框宽度动态计算最大字符数并通过 SVG `<clipPath>` 裁剪文字；新增并透传 `onEditScene` 给 `SceneFrameLayer`。
- `SceneFrameLayer.tsx` 与 `App.tsx`：在场景框标题栏「重排」左侧新增「编辑」按钮（`data-testid="scene-frame-edit"`），点击直达对应场景的 `SceneEditor`。

## Capabilities

### Modified Capabilities
- canvas-rendering: 远景 LOD 场景文本防重叠、流式虚影文字裁剪与场景框「编辑」快捷入口

## Impact

- 涉及文件：`src/canvas/renderer/ElementView.tsx`、`src/canvas/renderer/CanvasView.tsx`、`src/canvas/renderer/SceneFrameLayer.tsx`、`src/app/App.tsx` 及对应回归单测。
- 不改动 `src/shared/` 公共类型。
