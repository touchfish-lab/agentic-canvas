## Why

#289 · 真机探索测试发现 4 处高频画布与指令栏交互缺陷：
1. 双击画布图形时，若覆盖层或背景层承接了双击事件，`handleDoubleClick` 因 `target === event.currentTarget` 限制跳过几何命中回退，误建独立文本节点。
2. 右键点击图形时，`handleStageContextMenu` 仅查 `closest('[data-element-id]')` 无几何坐标回退，导致命中覆盖层时弹出空白画布菜单。
3. 底部统一指令栏中 `.ctx-popover.placement-up` 相对底行 `+` 按钮向上弹出，直接覆盖 `<textarea>`，且选项按钮缺少 `onMouseDown` 防失焦保护。
4. 拖拽相连图形时未关闭已打开的行内标签编辑器，导致浮空输入框滞留原地。

## What Changes

- `CanvasView.tsx`：`handleDoubleClick` 在 DOM 未命中 `[data-element-id]` 时始终回退到几何坐标命中节点或连线。
- `App.tsx`：`handleStageContextMenu` 在 DOM 未命中 `[data-element-id]` 时回退到按 `canvasPoint` 几何命中顶层可见元素；`onElementMove` / `onElementsMove` 自动关闭滞留的行内编辑框。
- `ContextComposerBar.tsx` & `workbench.css`：在 `.canvas-command-bar` 中让 `.command-bar-shell` 作为定位容器、`.ctx-add-wrap` 透传定位，使 `@` / `/` / `+` 弹层锚定在输入框整体上方；提及与技能选项增加 `onMouseDown` 防失焦。

## Capabilities

### Modified Capabilities
- canvas-interactions: 双击与右键几何坐标命中回退及拖拽时关闭行内编辑框
- workbench-ui: 底部指令栏上下文弹层避让输入框并防点击失焦

## Impact

- 涉及文件：`src/canvas/renderer/CanvasView.tsx`、`src/app/App.tsx`、`src/agent/panel/ContextComposerBar.tsx`、`src/app/styles/workbench.css` 及对应回归单测。
- 不改动 `src/shared/` 公共类型。
