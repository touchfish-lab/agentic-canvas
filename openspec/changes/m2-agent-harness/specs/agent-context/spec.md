# agent-context 规格增量

## ADDED Requirements

### Requirement: 画布上下文构建

ContextBuilder 必须（MUST）从当前 CanvasStore 快照构建 CanvasSummary、SelectedElements、NearbyElements；不得（MUST NOT）把未裁剪的完整文档直接注入 prompt。

#### Scenario: 选中元素优先
- **WHEN** 用户选中一个元素并发起指令
- **THEN** 上下文包含该元素的完整字段，并优先于附近元素和摘要

#### Scenario: 大画布裁剪
- **WHEN** 画布元素超过上下文预算
- **THEN** 摘要保留数量/类型/区域信息，附近元素按距离截断，选中元素不丢失

### Requirement: 历史摘要

ContextBuilder 必须（MUST）把归因事务按 episode 压缩成 HistorySummary，包含谁改了什么、影响了哪些元素，供后续 turn 使用。

#### Scenario: 多轮修改
- **WHEN** 用户连续两轮修改同一组元素
- **THEN** 第二轮上下文包含第一轮的简短变更摘要，而不是完整事务数组

### Requirement: 真实 provider 上下文一致

Mock 与真实 provider 必须（MUST）使用同一个 ContextBuilder 输出结构；provider 适配层不得（MUST NOT）自行拼接画布 JSON。

#### Scenario: 切换 provider
- **WHEN** 组装层从 Mock 切换到 OpenAI 兼容 provider
- **THEN** harness 收到的系统/用户上下文结构不变
