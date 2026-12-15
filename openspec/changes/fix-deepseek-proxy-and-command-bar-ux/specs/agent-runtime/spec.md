## ADDED Requirements

### Requirement: DeepSeek V4.1 思考模式与多步推理回传
OpenAI 兼容适配器在调用 DeepSeek V4.1 系列模型（如 `deepseek-flash`、`deepseek-v4-pro`）时，SHALL 在开启思考强度时同时注入 `thinking: { type: 'enabled' }` 与 `reasoning_effort`，并在多步工具调用的后续 `assistant` 消息中回传上一轮累积的 `reasoning_content`。

#### Scenario: DeepSeek V4.1 开启思考并执行多步工具调用
- **WHEN** 使用 `deepseek-flash` 且 `thinkingEffort` 为 `high` 执行多步工具调用
- **THEN** 首轮请求体包含 `thinking: { type: 'enabled' }` 与 `reasoning_effort: 'high'`，且次轮请求中的 `assistant` 工具调用消息携带首轮捕获的 `reasoning_content`

#### Scenario: DeepSeek V4.1 关闭思考模式
- **WHEN** 使用 `deepseek-flash` 且 `thinkingEffort` 为 `none`
- **THEN** 请求体省略 `thinking` 与 `reasoning_effort` 字段
