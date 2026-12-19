## Why

#322 后创建的分区可能遮住现有卡片，局部扩写还会把相邻列挤到一起。直线穿过文字时，用户也很难追踪实际的流程方向。

## What Changes

根据包围关系识别分区，先绘制底框，再绘制连线和卡片。插入按列对齐的详情时为下游行留空，修改时按同行同列传播位移。连线先尝试相邻与外围走廊，遇阻后沿卡片间隙搜索多折路径。

## Capabilities

### New Capabilities

- workbench-routing: 分离底框与内容，改善局部增量排版

### Modified Capabilities

- canvas-rendering

## Impact

分区推断依赖几何关系。复杂密集图的走廊可能全部受阻，工具仍返回潜在冲突供后续检查。
