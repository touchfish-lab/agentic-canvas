# Design: `tool-call-args-delta` 共享事件设计

## 目标

为 #201 的流式生长虚影提供 provider 无关的参数增量事件契约，兼容 Anthropic `input_json_delta`、OpenAI 兼容 `tool_calls[].function.arguments` 增量以及 Mock 分段回放，且完全向后兼容现有 `AgentEvent` 消费方。

## 事件载荷设计

```ts
| {
    readonly kind: 'tool-call-args-delta'
    readonly callId: string
    readonly toolName: string
    /** 本次新增的 JSON 参数文本分片 */
    readonly delta: string
    /** 截至当前的累计参数 JSON 文本（尚未闭合） */
    readonly partialJson: string
    /** 与本轮 episode-started / tool-call 一致的 episode ID */
    readonly episode: string
  }
```

### 字段权衡

1. **同时携带 `delta` 与 `partialJson`**：
   - `partialJson` 让无状态消费者（例如容错增量 JSON 解析器）可直接解析当前完整前缀，不必在多处重复维护拼接缓冲区；
   - `delta` 便于调试日志与测试断言每次增量分片。
2. **携带 `callId`、`toolName`、`episode`**：
   - 与 `tool-call` 事件对齐，消费方在收到配对 `tool-call` 或 `tool-finished` / `error` 时可按 `callId` 精确清理虚影；
   - `toolName` 让上层在首个增量到达时即能判断是否属于 `create_elements` / `create_scene`。
3. **可选且不破坏旧语义**：
   - 不支持参数流式预览的 Runtime 实现可以不发出该事件，只发 `tool-call`；
   - `tool-call-args-delta` 仅用于乐观 UI 预览，绝不触发 `ToolRegistryFacade.execute` 或写入 `CanvasStore` / `AgentSession`。

## 兼容性

- 所有现有只监听既有 `AgentEvent['kind']` 的 `switch` 或 `if` 链路默认忽略该事件（若存在 exhaustive check 则显式忽略），不改变任何既有行为。
