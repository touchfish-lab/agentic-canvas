# agent-panel-streaming Specification

## Purpose
让用户在回复持续生成时能顺畅阅读历史消息、按需回到底部，并在输入框中用键盘插入引用和技能。按帧合并新内容，避免重复解析未变化的历史消息。

## Requirements

### Requirement: 流式展示与历史复用
面板 SHALL 合并帧内连续增量并复用未变的历史回复。
#### Scenario: 帧前收到结束事件
- **WHEN** 增量抵达后同帧结束
- **THEN** 先提交完整增量再完成，历史无需重新解析

### Requirement: 阅读位置
三个视图 SHALL 允许上翻暂停，重试或点击悬浮按钮恢复跟随。
#### Scenario: 纠偏
- **WHEN** 用户阅读历史时纠偏生效
- **THEN** 保持阅读位置且回底按钮不占布局高度

### Requirement: 输入与反馈
输入框 SHALL 随换行增高，菜单支持键盘导航，思考、附件与展开状态有视觉反馈。
#### Scenario: 句中引用
- **WHEN** 在句中插入提及或技能并用键盘选取
- **THEN** 激活项保持可见，仅移除光标前的触发词
