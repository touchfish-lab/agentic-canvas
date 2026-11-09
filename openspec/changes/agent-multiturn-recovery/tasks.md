## 1. Durable session

- [x] 1.1 user/tool-call/tool-result/assistant/turn/compaction 关键事件即时 flush
- [x] 1.2 刷新后 orphan running tool-call 标为 interrupted
- [x] 1.4 open turn 写入显式 turn.status=interrupted
- [x] 1.5 tool output 进入后续 provider history（截断 4000 字符）
- [x] 1.3 provider history 合成缺失 tool result

## 2. Retry / queue

- [x] 2.1 initialLastInput 恢复最近 user，刷新后 retry 可用
- [x] 2.2 画布 composer 外部 prompt 队列 + 按 canvas 持久化
- [x] 2.3 补单测：durable tool-call、orphan 收尾、retry restore

## 3. 跨标签页锁

- [x] 3.1 localStorage lease + TTL + 心跳
- [x] 3.2 等待页轮询接管 / 只读 UI / send/retry 守卫
- [x] 3.3 锁单元测试

## 4. 验证

- [x] 4.1 lint / typecheck / test / format / build
- [x] 4.2 openspec validate
