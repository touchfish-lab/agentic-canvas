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

## 4. Step / Metrics

- [x] 4.1 turn 内 step 序号进入 request/tool 事件与 session
- [x] 4.2 tool-finished 记录 durationMs, ExecutionLog 展示
- [x] 4.3 单测 step=1 / duration>=0

## 5. 检索优化

- [x] 5.1 research_web 四组检索 + 分组输出
- [x] 5.2 图片 sourceType/尺寸元数据
- [x] 5.3 session 按 user/turn 边界截断
- [x] 5.4 搜索 5 分钟缓存, 重复研究不重复请求

## 6. 验证

- [x] 6.1 lint / typecheck / test / format / build
- [x] 6.2 openspec validate
