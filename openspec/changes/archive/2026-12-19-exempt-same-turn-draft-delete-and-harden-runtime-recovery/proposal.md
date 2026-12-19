## Why

体验任务 #339 的场景 13 中，Agent 在同一轮创建 10 个节点后删除其中 5 个，生成过程会等待用户确认，最长达 240 秒。用户需要对历史内容保持控制，同时允许 Agent 自行整理尚未完成的草稿。

## What Changes

- 仅将本轮 Agent 已提交的创建操作登记为草稿，重试时重新统计。
- 试算后按历史元素数量判断批量删除，保留完整审批内容和级联计划。
- 同轮修正参数后及时更新实时进度和执行摘要，展开时保留诊断。覆盖 #339 前两项验收。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `agent-panel`: 批量删除按历史元素数量触发，执行记录按修正结果展示。
- `review-hardening-and-qa-eval`: 验证级联历史元素和跨轮保护。

## Impact

涉及 `useAgentHarness` 的删除审批、`sessionView`、`ExecutionLog` 及真实画布工具测试。公共协议、事务写入方式和持久化格式保持不变。
