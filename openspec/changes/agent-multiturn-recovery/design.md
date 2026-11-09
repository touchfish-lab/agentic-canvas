# 设计

## Durable checkpoints

`SessionRecorder` 在 user/turn 开始、assistant 完成、tool-call、tool-result、error、compaction、turn 结束时调用 `AgentSession.flush()`。文本 delta 不逐块写，避免 localStorage 抖动。

## Interrupted turn

`deriveSessionView` 在重建视图结束时，把仍为 `running` 的 tool-call 标成 failure（“上次会话在工具返回结果前中断”）。provider history 由 `pairToolResults` 补齐合成 tool result，避免下一轮 400 invalid pairing。

## Retry restore

`AgentHarnessDeps.initialLastInput` 由 `useAgentHarness` 从最近一条 user 事件恢复；`retry()` 重新发送并带 `retry: true`，SessionRecorder 不重复写 user。

## Queue

`App` 以数组保存画布 composer 的外部 prompt；`AgentPanel` 只在非 busy 时消费队首，避免 busy 时 send 被丢弃。

## DSH 对照

DSH 的 `user/message` 独立事件、append-only session、turn/end reason 是本次对齐依据；step ID、tool pre/post hooks、output schema、跨标签页锁仍不在本次范围。

## 后续补强

- `recoverInterruptedTurns` 在载入时把 open turn 写成显式 `turn.status='interrupted'`；
- prompt 队列按 canvasId 写入 localStorage，刷新后恢复；
- `buildSessionHistory` 保留 tool result output（最多 4000 字符），避免下一轮丢图片 URL/来源。

## DSH step 元数据

- Harness 在当前 turn 内维护 step 序号；request / tool-started / tool-finished 携带 step。
- tool-finished 记录 durationMs；执行日志显示 Step 与耗时。
- 未引入独立 step-start/step-end 事件；后续可拆。
