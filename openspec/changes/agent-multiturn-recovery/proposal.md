# 多轮会话恢复（DSH 对齐）

## 问题

- 用户消息/工具调用只在 turn 结束落盘，刷新会丢当前 turn；
- 刷新后没有 turn 收尾的 tool-call 永久显示运行中；
- 刷新后 `lastInput` 丢失，错误气泡无法重试；
- 画布 composer 在 Agent busy 时发送会被直接丢弃。

## 目标

按 DSH 的 append-only session / interrupted turn 语义：

- 用户、assistant、tool-call、tool-result、turn、compaction 关键事件即时持久化；
- 无 turn 收尾的 tool-call 恢复为 interrupted；
- 从最近一条 user 事件恢复 `lastInput`，retry 可用；
- 画布 composer 的指令按队列顺序发送。

## 非目标

- 不接入 DSH 运行时；
- 不做跨标签页互斥锁；
- 不改变 provider 消息格式。
