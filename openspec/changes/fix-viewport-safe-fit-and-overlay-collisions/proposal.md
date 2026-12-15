## Why

#326 按实际可见区域适配内容。

## What Changes

测量工具栏、抽屉、小地图、提示和回执，结合舞台内边距预留净空。连线按绘制路径参与测量，空画布沿用画板适配。

## Capabilities

### New Capabilities

- workbench-safe-area: 按实际可见区域适配内容

## Impact

极窄视口的可读缩放与全图适配是两种不同操作，恢复可读缩放后可能需要平移。
