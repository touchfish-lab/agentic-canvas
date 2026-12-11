## MODIFIED Requirements

### Requirement: 流式与非流式行为
纯文本回复必须(MUST)流式输出到对话面板;包含工具调用的回合在执行层面必须(MUST)保持参数收齐后才进入执行链路的非流式门禁;在此前提下,Runtime 允许(MAY)在收齐完整参数并发出 `tool-call` 之前,通过 `AgentEvent` 的 `tool-call-args-delta` 事件增量上报工具参数文本分片(`callId`、`toolName`、`delta`、`partialJson`、`episode`),仅供上层乐观 UI 预览使用,不得(MUST NOT)据此提前执行工具或写入持久化状态。

每次 `tool-call-args-delta` 上报必须(MUST)同时满足以下契约不变量:
- 同一 `callId` 的全部 `tool-call-args-delta` 必须(MUST)早于配对的 `tool-call` 事件到达,且 `callId` 全程稳定一致;
- `delta` 必须(MUST)为非空字符串,`partialJson` 必须(MUST)等于该 `callId` 截至当前(含本片)所有 `delta` 按序拼接的结果,且末片 `partialJson` 解析后的对象等于配对 `tool-call.call.input`;
- `episode` 必须(MUST)与本轮 `episode-started.episode` 及配对 `tool-call.episode` 严格一致;
- 若上游流式分片尚未携带稳定的调用标识或工具名,Runtime 必须(MUST)先缓冲参数分片待身份与工具名齐备后再补发,不得(MUST NOT)提前发出无稳定 `callId` 或空 `toolName` 的增量事件;
- 收到 `tool-call-args-delta` 时消费方与 Harness 不得(MUST NOT)触发 `tool-started`、`ToolRegistryFacade.execute` 或任何对 `CanvasStore` / `AgentSession` 的写入。

#### Scenario: 混合回复
- **WHEN** 一轮回复先输出说明文本再发起工具调用
- **THEN** 文本部分流式到达面板,工具调用部分在参数收齐后进入执行链路

#### Scenario: 工具参数流式增量预览事件与执行门禁不变量
- **WHEN** Runtime 在接收模型工具调用参数的过程中发出一个或多个 `tool-call-args-delta` 事件,随后在参数收齐后发出同 `callId` 的 `tool-call` 事件
- **THEN** 所有增量事件满足 `callId` 稳定、`delta` 非空、`partialJson` 等于累计拼接、`episode` 与 `episode-started` / `tool-call` 一致;在 `tool-call` 到达之前不得触发 `tool-started`、`executeTool` 及任何 `CanvasStore`/`AgentSession` 写入,工具实际执行仅在完整 `tool-call` 到达后触发

#### Scenario: 首片缺少调用标识或工具名时延迟补发
- **WHEN** 上游兼容服务的首条工具参数分片未携带 `id` 或 `function.name`,后续分片才补齐身份与工具名
- **THEN** Runtime 先缓冲已到达的参数分片而不提前发出无稳定 `callId` 或缺 `toolName` 的 `tool-call-args-delta`,待 `callId` 与 `toolName` 齐备后按不变量补发,保证后续 `delta` 拼接结果仍等于 `partialJson` 与最终 `tool-call.call.input`

#### Scenario: 旧消费方兼容忽略增量事件
- **WHEN** 仅处理既有 `AgentEvent` 分支的消费方(如旧 `switch` 逻辑)收到 `tool-call-args-delta` 事件
- **THEN** 该消费方安全忽略该事件且不抛错、不改变既有执行结果
