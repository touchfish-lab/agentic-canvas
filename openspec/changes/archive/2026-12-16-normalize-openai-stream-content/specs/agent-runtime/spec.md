## ADDED Requirements

### Requirement: 兼容流式增量的文本边界
OpenAI 兼容适配器 SHALL 仅将非空字符串及文本块中的字符串传给文本流。

#### Scenario: 工具帧无文本
- **WHEN** 增量的 content 为 null 或非文本对象且携带合法工具调用
- **THEN** 不发送文本增量，工具调用仍然保留

#### Scenario: 混合内容块
- **WHEN** 增量包含按顺序排列的文本与非文本块
- **THEN** 只按原序输出文本，保留空格，不丢弃同帧推理信息
