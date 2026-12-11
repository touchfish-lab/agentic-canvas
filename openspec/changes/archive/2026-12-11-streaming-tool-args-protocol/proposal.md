# Proposal: 共享协议新增工具参数流式增量事件 (`tool-call-args-delta`)

## Why

按 #201（流式生长虚影）目标，真实供应商（Anthropic `input_json_delta`、OpenAI 兼容 `tool_calls[].function.arguments` 增量）在生成大型 `create_elements` / `create_scene` 参数时往往需要 12~30 秒。此前 `AgentEvent` 仅在参数完全收齐后发出 `tool-call`，上层无法在这段时间内呈现乐观 UI。

按 `AGENTS.md` 规定，`src/shared/` 的公共类型改动须单独走小 PR 并取得三线（A/B/C）同意。本变更只冻结 `src/shared/agent-runtime.ts` 中的事件契约，不包含具体 provider 发出、增量 JSON 解析与画布虚影渲染实现（后续在 #201 主 PR 交付）。

## What Changes

- 在 `src/shared/agent-runtime.ts` 的 `AgentEvent` 联合类型新增 `tool-call-args-delta` 分支：
  - `kind: 'tool-call-args-delta'`
  - `callId: string`（与后续配对的 `tool-call` 事件中 `call.callId` 一致）
  - `toolName: string`（正在流式生成的工具名）
  - `delta: string`（本次新增的 JSON 参数文本分片）
  - `partialJson: string`（截至当前的累计参数 JSON 文本，尚未闭合）
  - `episode: string`（与所属轮次的 `episode-started` / `tool-call` 一致）
- 保持「工具调用参数收齐后才进入执行链路」的既有执行语义不变：`tool-call-args-delta` 为可选预览事件，消费方无需处理时可安全忽略。

## Capabilities

### Modified Capabilities

- `agent-runtime`：允许 Runtime 在参数收齐发出 `tool-call` 之前，可选地增量发出 `tool-call-args-delta` 预览事件，不改变工具执行的完整性校验与非流式执行门禁。

## Impact

- 仅修改 `src/shared/agent-runtime.ts` 与相关消费处（若有穷举检查则安全忽略）；不改变任何运行期行为、持久化格式或工具执行契约。
- 涉及 `src/shared/` 公共类型，需三人同意后合入 `main`。
