# session-recovery Specification

## Purpose
定义 Agent 多轮会话的持久化与恢复契约:每个关键事件(用户消息、工具调用、工具结果、assistant 完成、turn 结束)落盘,刷新或崩溃后按持久化历史重建会话,把没有结果的工具调用标记为中断并允许重试,保证多轮对话跨页面刷新不丢上下文、不产生孤儿工具调用。

## Requirements

### Requirement: 多轮会话可恢复

系统必须（MUST）在用户消息、工具调用、工具结果、assistant 完成和 turn 结束时持久化 AgentSession；刷新后必须（MUST）把没有结果的工具调用标记为中断，并允许重试最近一轮用户输入。

#### Scenario: 工具执行中刷新

- **WHEN** 刷新发生在 tool-call 之后、tool-result 之前
- **THEN** 恢复后该工具显示中断，下一轮 provider 历史仍有配对的合成 tool result

#### Scenario: 忙碌时从画布 composer 发指令

- **WHEN** Agent 正在执行时用户从画布 composer 连续提交两条指令
- **THEN** 两条指令排队，当前轮结束后按顺序执行，不丢失

### Requirement: 单画布 Agent 写入锁

同一 canvas 必须（MUST）同一时刻只有一个标签页持有 Agent 写入租约;其他标签页必须（MUST）显示只读状态并拒绝 send/retry。租约必须（MUST）有 TTL 与心跳；每次工具写 store 前必须（MUST）重新校验租约；标签页卸载时释放。

#### Scenario: 双标签页
- **WHEN** 标签页 A 正在使用画布，标签页 B 打开同一画布
- **THEN** B 不执行工具或写 store，A 关闭后 B 可在租约检查时接管
