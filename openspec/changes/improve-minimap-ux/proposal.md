## Why

#238 · 缩略框只按缩放倍数估算，与舞台尺寸、变换原点不符，也不能拖动。

## What Changes

依据实际投影绘制视口交集并支持点击、连续拖动。

## Capabilities

### Modified Capabilities

- workbench-ui: 小地图连续导航

## Impact

仅工作台局部交互及测试，不改变文档格式与服务端。
