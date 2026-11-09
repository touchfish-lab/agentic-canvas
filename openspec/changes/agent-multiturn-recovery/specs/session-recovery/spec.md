## ADDED Requirements

### Requirement: 多轮会话可恢复

系统必须（MUST）在用户消息、工具调用、工具结果、assistant 完成和 turn 结束时持久化 AgentSession；刷新后必须（MUST）把没有结果的工具调用标记为中断，并允许重试最近一轮用户输入。

#### Scenario: 工具执行中刷新

- **WHEN** 刷新发生在 tool-call 之后、tool-result 之前
- **THEN** 恢复后该工具显示中断，下一轮 provider 历史仍有配对的合成 tool result

#### Scenario: 忙碌时从画布 composer 发指令

- **WHEN** Agent 正在执行时用户从画布 composer 连续提交两条指令
- **THEN** 两条指令排队，当前轮结束后按顺序执行，不丢失
