## Why

#328 同一种纵向排版无法同时表达晋级关系、跨阶段责任和里程碑。用户需要按轮次、泳道和时间分别阅读这些图表，并能在同一轮继续添加另一张图。

## What Changes

使用同一批可编辑图元表达三种布局。赛程按轮次居中，泳道共用列节距，路线图按顺序交替上下批注。仅在没有显式边时补齐确定关系。

## Capabilities

### New Capabilities

- workbench-domain-layout: 增加赛程、泳道与路线图布局

### Modified Capabilities

- tool-calling-protocol

## Impact

离线示例只演示结构。对比度修正支持十六进制及 RGB 实色底上的文字，在浏览器中也解析命名色及 HSL 等静态色值，按文字透明度合成后判定。背景半透明、动态 CSS 变量或显式隐藏文字时保留原值。
