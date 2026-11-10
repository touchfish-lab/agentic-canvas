# Proposal

## Why

当前 connector 只能由 Agent 在 `create_elements` 中顺带创建，用户无法把两个已有元素连起来；渲染又是不带折角的直线，容易穿过节点、文字和标签。这是画布从“能生成图”走向“能编辑图”的关键缺口。

## What Changes

- 选中文本/图形时显示四向连接点；
- 从连接点拖到另一个节点，松手创建 connector；
- 连接事务保存显式 `fromAnchor` / `toAnchor`；
- 拖拽期间显示预览线和高亮目标，空白处松手取消；
- 禁止自连、禁止连接到 connector；
- connector 改为圆角正交折线，标签放在路径中点；
- 保持现有拖动、缩放、双击编辑、删除、撤销/重做行为。

## Capabilities

### New Capabilities

- `canvas-connectors`：用户从已有元素创建连接、锚点持久化、正交折线渲染。

### Modified Capabilities

- 无。

## 关联

- issue #48

## Impact

- 代码：`src/canvas/renderer/CanvasView.tsx`、`ElementView.tsx`、`src/shared/geometry.ts`、`src/canvas/interactions/userTransactions.ts`、`src/app/App.tsx`。
- 接口：新增 CanvasView `onConnect` 回调；不改 store / transaction 结构。
- 测试：renderer 连接交互、geometry 路由、userTransactions connector 构造、App 事务接线。
- 非目标：障碍物 A* 避让、端点重连、多选、视口缩放。
