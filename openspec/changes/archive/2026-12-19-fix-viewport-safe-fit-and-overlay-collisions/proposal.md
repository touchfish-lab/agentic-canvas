## Why

#326 工具条和协作舱占据了画布的一部分。在完整窗口范围内计算缩放会让图表被遮住，缩放与选区变化还可能让浮层按钮无法点击。

## What Changes

测量工具栏、抽屉、小地图、提示和回执，结合舞台内边距预留净空。连线按绘制路径参与测量，空画布沿用画板适配。

核对快捷键帮助浮层在明暗主题中的可读性。修正浏览器测试在入场首帧采到零处可见文字的问题，保留现有动画、字号和对比度要求。

## Capabilities

### New Capabilities

- workbench-safe-area: 按实际可见区域适配内容

### Modified Capabilities

- canvas-interactions
- workbench-ui
- canvas-insights

## Impact

极窄视口的可读缩放与全图适配是两种不同操作，恢复可读缩放后可能需要平移。
