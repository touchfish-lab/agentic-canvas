## Why

连线是流程图与架构图创作中最高频的手工交互之一，但当前画布连线体验存在三处明显断层（issue `#238`）：
1. **起线门槛高且落点锚点不可控**：用户必须先单击选中源节点才能看到连接锚点，且拖向目标节点时只能自动落边，无法在目标节点四向锚点之间精准吸附选择。
2. **连错节点或锚点只能删掉重画**：选中已有连线后两端仅渲染静态圆点（`pointerEvents="none"`），不支持拖拽任一端点重连到其他节点或同节点的另一侧锚点。
3. **连线样式与文案编辑能力缺失**：选中连线时顶部浮动工具条仅有「历史 / 删除 / 问 AI」，无法直接切换实线/虚线、单向/双向/无箭头、连线颜色、一键调转方向或一键添加线上标签。

## What Changes

- **未选中节点悬停快速引线 + 目标四向锚点磁吸**：鼠标悬停任意未选中节点即在四边浮现轻量快速引线锚点（`data-role="hover-connection-port"`，无需预先点击选中），拖拽引线靠近目标节点四边锚点（`24px` 半径内）时提供可视化磁吸环与精准侧边锁定。
- **选中连线两端手柄拖拽重连（`data-role="connector-reconnect-handle"`）**：单选连线时起点与终点升级为可拖拽重连手柄，可改连到其他节点或同一节点的任意侧边锚点，单条原子更新事务落库并支持单步 `Ctrl/Cmd+Z` 撤销。
- **线上 `+ 标签` 胶囊与折线几何双击容错**：单选无文案连线时在中点浮现 `+ 标签` 快捷胶囊（`data-testid="connector-add-label-btn"`），并为 `dblclick` 补充 `<= 10px` 折线几何距离兜底命中，解决细线双击偶发落空问题。
- **选中连线专属浮动精修工具条（`ConnectorToolbarSection`）**：选中连线时在 `SelectionToolbar` 内联提供线条配色、实线/虚线切换、单向/双向/无箭头切换、一键方向反转（`⇄`）及「标签」编辑入口。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-connectors`: 支持未选中节点悬停引线、目标四向锚点磁吸、端点拖拽重连与折线几何双击命中编辑。
- `workbench-ui`: 升级选中连线时的上下文浮动工具条（实虚线、箭头模式、线条配色、方向反转与标签编辑）。

## Impact

- `src/canvas/interactions/connectorEditing.ts`
- `src/canvas/renderer/CanvasView.tsx`
- `src/app/ui/ConnectorToolbarSection.tsx`、`src/app/ui/SelectionToolbar.tsx`、`src/app/styles/connector-craft.css`、`src/app/main.tsx`
- `src/app/App.tsx`
- `src/canvas/__tests__/connector-craft.test.tsx`
