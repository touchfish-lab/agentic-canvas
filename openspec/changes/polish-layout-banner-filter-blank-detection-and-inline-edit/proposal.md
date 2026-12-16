# Proposal

## Why

任务 #341 中，全选排版会把宽幅矩形标题算入卡片尺寸，居中的操作面板遮挡选区。新建空白框缺少静置后的定稿时机，编辑中的卡片仍显示缩放句柄。

## What Changes

- 保护上下边缘的宽幅矩形，缩小多选排版面板并显示 Shift 连续操作提示。
- 分区生成时约束单一标题，已有文字保留。
- 有内容的画布上，空白图形静置 3 秒后参与体检，按图形数量展示空白计数。
- 行内编辑期间用聚焦外环替代选中框和缩放句柄。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `canvas-interactions`：全选排版、分区标题和编辑聚焦。
- `canvas-insights`：手工新建元素的创作宽限与空白计数。

## Impact

涉及工作台、CanvasView、体检规则、Agent 提示与创建工具。保留公共类型、视口、输入手势、ElementView 文字和现有测试定位标识。
