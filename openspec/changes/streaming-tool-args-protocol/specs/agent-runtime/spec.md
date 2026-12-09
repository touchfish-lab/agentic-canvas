## MODIFIED Requirements

### Requirement: 流式与非流式行为
纯文本回复必须(MUST)流式输出到对话面板;包含工具调用的回合在执行层面必须(MUST)保持参数收齐后才进入执行链路的非流式门禁;在此前提下,Runtime 允许(MAY)在收齐完整参数并发出 `tool-call` 之前,通过 `AgentEvent` 的 `tool-call-args-delta` 事件增量上报工具参数文本分片(`callId`、`toolName`、`delta`、`partialJson`、`episode`),仅供上层乐观 UI 预览使用,不得(MUST NOT)据此提前执行工具或写入持久化状态。

#### Scenario: 混合回复
- **WHEN** 一轮回复先输出说明文本再发起工具调用
- **THEN** 文本部分流式到达面板,工具调用部分在参数收齐后进入执行链路

#### Scenario: 工具参数流式增量预览事件
- **WHEN** Runtime 在接收模型工具调用参数的过程中发出一个或多个 `tool-call-args-delta` 事件,随后在参数收齐后发出同 `callId` 的 `tool-call` 事件
- **THEN** 消费方可通过 `tool-call-args-delta` 读取 `callId`、`toolName`、`delta`、`partialJson` 与 `episode` 进行只读预览,工具实际执行仍仅在完整 `tool-call` 到达后触发
