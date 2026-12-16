## 1. 画布命中回退与行内编辑框收起 (#289)

- [x] 1.1 `CanvasView.tsx` `handleDoubleClick` 移除 `target === event.currentTarget` 限制，无条件回退几何坐标命中节点/连线
- [x] 1.2 `App.tsx` `handleStageContextMenu` 增加 `canvasPoint` 几何命中回退，并在 `onElementMove` / `onElementsMove` 自动关闭浮空行内编辑框

## 2. 指令栏上下文弹层锚定与防失焦 (#289)

- [x] 2.1 `workbench.css` 与 `ContextComposerBar.tsx` 将底部指令栏弹层锚定到 `.command-bar-shell` 上方并为选项添加 `onMouseDown` 防失焦
- [x] 2.2 补充回归单测并全量通过本地校验
