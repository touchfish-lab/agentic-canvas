## Context

- `CanvasStore` 的 `ALLOWED_PATCH_KEYS.connector`（`src/canvas/store.ts`）原生支持通过 `update` 操作原子修改 `fromId`、`toId`、`fromAnchor`、`toAnchor`、`position`、`size`、`text` 与 `style`（含 `stroke`、`strokeStyle`、`arrowStart`、`arrowEnd`），无需修改 `src/shared/` 的任何公共类型。
- 既有 E2E 与单测（`f1-canvas-authoring.spec.ts`、`viewport-centered-spawn.test.tsx`、`renderer.test.tsx`）对单选节点的 `[data-role="connection-port"]` 数量（精确 4 个，按 `Escape` 清空选区后归零）与中心落点 `toAnchor` 推断有明确契约。

## Goals / Non-Goals

- **Goals**：
  - 打通「悬停即连 → 目标侧边精准磁吸 → 端点自由重连 → 浮动工具条一键调样式/方向/标签」的完整专业白板连线精修闭环。
  - 100% 保持既有 `[data-role="connection-port"]` 与导出净化（`<g data-layer="selection">` 及 `[data-role="connection-preview"]` 自动剥离）契约零回归。
- **Non-Goals**：
  - 不修改 `src/shared/` 公共类型定义。
  - 不改变多选普通图形节点时的 `SelectionToolbar` 宽度与折叠策略。

## Decisions

1. **编辑态手柄角色分离与悬浮防闪烁**：
   - 单选节点继续使用 `data-role="connection-port"`；未选中悬停节点使用 `data-role="hover-connection-port"` 并配合 `data-hover-node-id` 关联指针进出事件，消除鼠标从图形边缘移向锚点圆圈时的闪烁。
   - 选中连线端点使用 `data-role="connector-reconnect-handle"`（`data-endpoint="from" | "to"`），全部挂载于 `<g data-layer="selection">` 内，SVG/PNG 导出自动剥离。
2. **两级目标锚点判定（磁吸优先 + 中心几何回退）**：
   - 指针距离目标节点某一侧锚点 `<= 24px` 时精确吸附该侧锚点并高亮磁吸圆环；指针落在目标节点内部中心区域（距各侧锚点 `> 24px`）时回退至 `resolveConnectorSide(target, 'auto', sourceCenter)`，兼顾精准控边与快速拖拽连线。
3. **原子重连与一键反向**：
   - 重连与反向均通过 `buildUserUpdateTransaction` 同步更新端点 ID、锚点与投影包围盒（`position` / `size`），严格拒绝自环（`fromId === toId`），单次 `Ctrl/Cmd+Z` 即可回退。

## Risks / Trade-offs

- **重连重复边冲突**：若用户将连线重连至已存在同向同锚点连线的一对节点，允许同对节点不同锚点或更新现有连线，仅阻止 `fromId === toId` 自环以符合 `StoreInvariantError` 约束。
