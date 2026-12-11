## ADDED Requirements

### Requirement: 供应商适配器与 Mock Runtime 的工具参数增量上报
Anthropic 适配器、OpenAI 兼容适配器与 `ProviderRuntime` 必须（MUST）在流式接收模型工具调用参数分片时实时向上层发出 `tool-call-args-delta` 事件，携带稳定的 `callId`、`toolName`、本次新增分片 `delta`、截至当前的累计参数文本 `partialJson` 以及当前 `episode`；该事件仅用于乐观预览，完整 `tool-call` 仍必须在参数收齐后发出。Mock Runtime 必须（MUST）支持将工具调用参数按自定义分片分段发出 `tool-call-args-delta` 事件后再发出完整 `tool-call`，以支持离线本地验证与自动化测试。

#### Scenario: Anthropic 适配器流式上报 input_json_delta
- **WHEN** Anthropic Messages SSE 依次推送多个 `content_block_delta`（`delta.type === 'input_json_delta'`）后推送 `content_block_stop`
- **THEN** 适配器对每个非空分片按序产出 `tool-call-args-delta`（`partialJson` 逐步累积），并在块结束时产出同 `callId` 的完整 `tool-call`

#### Scenario: OpenAI 兼容适配器流式上报 function.arguments 增量
- **WHEN** OpenAI Chat Completions SSE 依次推送多个携带 `delta.tool_calls[].function.arguments` 的分片后结束
- **THEN** 适配器对每个非空参数分片按序产出 `tool-call-args-delta`（`partialJson` 逐步累积），并在流结束时产出同 `callId` 的完整 `tool-call`

#### Scenario: Mock Runtime 分段吐出工具参数
- **WHEN** 脚本化 Mock Runtime 为某次工具调用配置了多个参数分片并执行该轮对话
- **THEN** Runtime 按序发出对应次数的 `tool-call-args-delta` 事件，随后发出包含完整解析入参的 `tool-call` 事件
