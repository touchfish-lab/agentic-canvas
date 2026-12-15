## Context

`ShapeElementView` 已通过 `constrainToNode` 约束远景标签不溢出节点，但 `TextElementView` 始终放开 `lodLabelScale`，对 `product-mindmap` 参数卡与 `comparison-table` 表格行等密集排布的场景内文本造成严重重叠。同时流式虚影 `<text>` 缺少宽度约束与裁剪，而 `SceneFrameLayer` 缺少编辑入口。

## Decisions

1. **按 `sceneId` 区分文本远景约束**：仅对 `element.sceneId !== undefined` 的场景内文本启用 `constrainToNode`，保留自由独立 `TextElement` 的远景可读性放大补偿。
2. **虚影文字宽度拟合 + `<clipPath>` 双保险**：估算框内可容纳字符数做提前省略，并用 `<clipPath>` 精确裁切在 `{ x + 4, y + 2, w - 8, h - 4 }` 内，保持 `<text>` DOM 结构兼容现有测试。
3. **场景框标题栏并列「编辑 / 重排」**：当 `onEditScene` 传入时在「重排」左侧渲染同尺寸「编辑」按钮（`REFLOW_BUTTON_WIDTH` 间距 6px），并阻止 `pointerDown` / `click` 冒泡避免误触发画布拖拽。

## Risks

- 需确保无 `onEditScene` 传入时既有 `scene-frame.test.tsx` 行为完全不变；`<clipPath>` ID 需清理非字母数字字符避免 SVG URL 引用冲突。
