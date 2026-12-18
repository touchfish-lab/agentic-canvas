## Why
#363 中生成时切走画布，原会话没有可见终态和恢复入口，重新发起还可能重复已有事务。
## What Changes
切换时同步收尾原会话并阻断后续写入。展示中断原因与已提交事务数，允许重试并识别已完成操作。
## Capabilities
### Modified Capabilities
- session-recovery: 中止回执和重试去重。
## Impact
AgentSession、面板、错误条目中的可选事务数和中断恢复测试，不修改共享类型或画布数据格式。

## 增量复核
中断恢复证据时需要可重复验证的证据。
