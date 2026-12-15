## ADDED Requirements
### Requirement: AI 生成过程反馈
画布 SHALL 仅在预览和回执层播放生成反馈，不修改图元或延迟提交。
#### Scenario: 增量生成
- **WHEN** AI 新增虚影节点和连线
- **THEN** 新节点淡入，连线从起点描绘，已有虚影不重播，清除虚影时取消动画
#### Scenario: 快速提交
- **WHEN** AI 回执出现新建连线
- **THEN** 沿其实际路径短暂描亮后消失，保持命中与导出不变
#### Scenario: 静态回退
- **WHEN** 系统减弱动态效果或缺少 Web Animations
- **THEN** 直接显示静态预览和正式内容
