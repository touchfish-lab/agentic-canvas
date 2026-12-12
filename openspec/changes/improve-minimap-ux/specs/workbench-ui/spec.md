## ADDED Requirements

### Requirement: 小地图连续导航
工作台 SHALL 依据实际投影绘制视口交集并支持点击、连续拖动。

#### Scenario: 小地图连续导航流程
- **WHEN** 放大后在小地图按住并拖动到边缘，松开继续移动
- **THEN** 松开前画板和视口框同步移动，松开后停止，元素位置不变
