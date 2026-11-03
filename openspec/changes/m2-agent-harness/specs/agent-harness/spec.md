# agent-harness 规格增量

## ADDED Requirements

### Requirement: Harness 拥有完整 turn 循环

`AgentHarness` 必须（MUST）拥有一次用户指令的完整生命周期：创建 turn、消费 Runtime 事件、执行 tool-call、resume、结束或失败；UI 不得（MUST NOT）自行消费 Runtime 的工具循环。

#### Scenario: 文本 turn
- **WHEN** Runtime 只返回文本事件
- **THEN** harness 依次发出 turn-started、text-delta、turn-finished，UI 不执行任何工具

#### Scenario: 工具 turn
- **WHEN** Runtime 发出 tool-call
- **THEN** harness 调用注入的 executeTool，将结果 resume 给 Runtime，并继续消费直到 turn-done

### Requirement: 取消与重试

Harness 必须（MUST）支持取消进行中的 turn，并把取消与失败区分；重试必须（MUST）创建新 turn，不得复用未完成的工具状态。

#### Scenario: 用户停止
- **WHEN** 用户在工具执行前调用 stop
- **THEN** harness 发出 turn-aborted，未完成的 tool-call 不再执行

#### Scenario: 失败后重试
- **WHEN** 一个 turn 因 provider 错误失败，用户重试
- **THEN** 新 turn 保留用户消息，旧 turn 的未完成 assistant/tool 记录被标记为丢弃

### Requirement: Harness 可独立测试

Harness 必须（MUST）在不依赖 React DOM 的情况下被驱动和断言其事件序列。

#### Scenario: 纯 TypeScript 测试
- **WHEN** 测试注入 Mock Runtime 与 executeTool stub
- **THEN** 可以断言事件顺序、工具调用参数和 resume 次数
