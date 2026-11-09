## 1. Durable session

- [x] 1.1 user/tool-call/tool-result/assistant/turn/compaction 关键事件即时 flush
- [x] 1.2 刷新后 orphan running tool-call 标为 interrupted
- [x] 1.3 provider history 合成缺失 tool result

## 2. Retry / queue

- [x] 2.1 initialLastInput 恢复最近 user，刷新后 retry 可用
- [x] 2.2 画布 composer 外部 prompt 队列
- [x] 2.3 补单测：durable tool-call、orphan 收尾、retry restore

## 3. 验证

- [x] 3.1 lint / typecheck / test / format / build
- [x] 3.2 openspec validate
