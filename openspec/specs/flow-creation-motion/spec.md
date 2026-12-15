# flow-creation-motion Specification

## Purpose
TBD - created by archiving change animate-flow-creation. Update Purpose after archive.

## Requirements

### Requirement: AI 生成过程反馈
画布 SHALL 仅在预览和回执层播放生成反馈，不修改图元或延迟提交。
#### Scenario: 增量生成
- **WHEN** AI 新增虚影节点和连线
- **THEN** 新节点淡入，连线从起点描绘，已有虚影不重播，清除虚影时取消动画
#### Scenario: 快速提交
- **WHEN** AI 回执出现新建连线
- **THEN** 沿其实际路径短暂描亮后消失，保持命中与导出不变
#### Scenario: 大批量连线与用户打断
- **WHEN** 一次回执新建的连线超过 48 条，或用户在描亮期间按下指针
- **THEN** 最多描亮 48 条且整体不超过 1.2 秒；按下指针立即清除全部临时描亮路径
#### Scenario: 开发态重复绑定
- **WHEN** 画布在 React StrictMode 下挂载虚影或回执层
- **THEN** 每个虚影与每次回执只播放一次，卸载后不残留临时路径
#### Scenario: 静态回退
- **WHEN** 系统减弱动态效果或缺少 Web Animations
- **THEN** 直接显示静态预览和正式内容
