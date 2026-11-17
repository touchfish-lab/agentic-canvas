# model-reasoning Specification

## Purpose

定义模型思考强度调节与推理流展示契约：约束 `off` / `low` / `medium` / `high` 四档思考强度与自定义模型名称持久化配置、各供应商适配器的推理参数门控与多步续接传递，以及流式 `thinking-delta` 的可折叠渲染与会话恢复。

## Requirements

### Requirement: 可配置的模型思考强度与动态模型覆盖

工作台必须（MUST）提供持久化的模型思考强度四档配置（`off` / `low` / `medium` / `high`）与自定义模型名称覆盖入口。当思考强度不为 `off` 时，OpenAI 兼容适配器必须（MUST）注入 `reasoning_effort`，Anthropic 适配器必须（MUST）注入对应 `budget_tokens` 的 `thinking` 配置并自动保障 `max_tokens` 余量；为 `off` 时必须（MUST）省略推理请求字段。

#### Scenario: 开启深度思考强度发送请求

- **WHEN** 用户将思考强度设为 `high` 并向真实模型发起对话
- **THEN** 请求载荷包含对应的 `reasoning_effort` 或 `thinking.budget_tokens` 参数

### Requirement: 流式思考过程解析与可折叠展示

Provider 适配器与 Runtime 必须（MUST）解析上游 SSE 流中的推理思考增量文本（OpenAI 兼容 `delta.reasoning_content` / `delta.reasoning` 与 Anthropic `thinking_delta`）并传递至面板层；面板必须（MUST）以可折叠思考块展示模型推理过程并持久化至会话记录。

#### Scenario: 接收并折叠展示思考过程

- **WHEN** 模型在流式响应中先返回思考增量片段随后返回正文回复
- **THEN** 对话流在回复上方展示可展开/折叠的思考过程区块，刷新恢复后思考内容仍然保留
