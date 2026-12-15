## Context

SVG 画布中存在选中框、锚点与背景层等覆盖节点；真实浏览器中双击或右键点击图形时事件 `target` 可能落在非 `[data-element-id]` 节点上。同时底部指令栏内 `AddContextControl` 嵌套于动作栏，导致 `bottom: calc(100% + 8px)` 覆盖了上方的输入框。

## Decisions

1. **统一几何命中兜底**：`CanvasView.handleDoubleClick` 在 `group === null` 时无条件回退到 `nodeAtPoint(point, '') ?? findConnectorAtPoint(...)`；`App.handleStageContextMenu` 在 `targetGroup === null` 时按倒序遍历非 `scene` / 非 `connector` 可见元素的包围盒命中 `canvasPoint`。
2. **向上弹层锚定到指令栏外框**：在 `.canvas-command-bar .command-bar-shell` 设置 `position: relative`，在 `.canvas-command-bar .ctx-add-wrap` 设置 `position: static`，使 `.ctx-popover.placement-up` 完整浮于整个指令栏上方不遮挡输入区。
3. **拖拽关闭行内编辑框**：在 `onElementMove` / `onElementsMove` 回调首行检查 `editorPoint !== null` 并调用 `resetEditorState()`。

## Risks

- 空白画布双击（不落在任何节点/连线包围盒内）几何命中仍返回 `null`，继续正常触发 `onCanvasDoubleClick` 新建文本，不影响既有行为。
