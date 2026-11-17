# loop-memory Specification

## Purpose

定义 per-canvas 会话记忆契约:每个画布的记忆相互隔离,Agent 行为记录为可压缩的记忆条目,provider-visible 历史在压缩后保持自洽,记忆随会话持久化。保证刷新后 Agent 上下文不丢失。

## Requirements

### Requirement: per-canvas 记忆隔离

AgentSession 必须（MUST）以 canvasId 作为命名空间，切换画布时加载对应记忆，新建画布不得（MUST NOT）继承旧画的对话或工具结果。

#### Scenario: 切换画布
- **WHEN** 用户从画布 A 切到画布 B
- **THEN** harness 使用 B 的记忆，A 的消息不出现在 B 的上下文

#### Scenario: 新建画布
- **WHEN** 用户新建画布
- **THEN** 新画布从空记忆开始，旧画布记忆仍可按 canvasId 恢复

### Requirement: 记忆记录与压缩

AgentSession 必须（MUST）记录 user、assistant、tool-call、tool-result、error、episode、turn；当上下文超过 token 预算时必须（MUST）裁剪或摘要，且保留当前 turn 与选中元素。

#### Scenario: 超预算
- **WHEN** 历史消息与工具结果超过预算
- **THEN** 先压缩历史为摘要，不删除当前用户消息和当前 turn 的工具结果

### Requirement: provider-visible 历史自洽

发生给 provider 的历史必须（MUST）满足 tool-call 与 tool-result 一一配对：中途被取消或中断的 turn，其未完成 tool-call 要以错误结果补齐后再发送；不得（MUST NOT）把半截 turn 直接写入历史导致会话永久不可用。

#### Scenario: 工具执行中关闭页面
- **WHEN** 持久化的事件里存在没有结果的 tool-call
- **THEN** 构建历史时按 callId 补齐 `aborted` 工具结果，后续 turn 仍可正常发出

#### Scenario: 取消后再次发送
- **WHEN** 用户停止一轮生成后继续提问
- **THEN** 新请求的历史仍然配对完整，provider 不返回 invalid tool pairing

### Requirement: 记忆持久化

AgentSession 必须（MUST）持久化到本地命名空间，并在刷新后恢复；损坏或版本不兼容时以空记忆启动并提示，不得（MUST NOT）导致 harness 崩溃。

#### Scenario: 写入失败保留待写状态
- **WHEN** 本地存储写入抛配额错误
- **THEN** 脏标记保留，下次 flush 重试，不静默丢弃本轮事件

#### Scenario: 损坏事件被丢弃
- **WHEN** 存储中的事件 payload 缺少必需字段（如 tool-result 没有 result）
- **THEN** 该事件被跳过，其余事件仍可恢复，界面不白屏

#### Scenario: 刷新恢复
- **WHEN** 用户在完成一轮对话后刷新
- **THEN** 上一轮消息与工具结果恢复，下一次 turn 可引用
