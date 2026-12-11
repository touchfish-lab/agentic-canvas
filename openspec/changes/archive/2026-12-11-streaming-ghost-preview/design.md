# Design: streaming-ghost-preview

## 架构总览

```
SSE / Mock 分片
  ├── AnthropicAdapter (input_json_delta)  ──┐
  ├── OpenAICompatibleAdapter (arguments) ──┼──> ProviderStreamEvent('tool-call-args-delta')
  └── MockRuntime (streamToolArgs)        ──┘        │
                                                     ▼
                                     AgentEvent('tool-call-args-delta')
                                                     │
                                                     ▼
                                     HarnessEvent('tool-call-args-delta')
                                                     │
                                                     ▼
                  createIncrementalStreamingGhostParser / parseStreamingToolGhosts
                                                     │
                                                     ▼
                          useAgentHarness.streamingGhosts (按 callId 聚合)
                                                     │
                                                     ▼
                     CanvasView <g data-layer="streaming-ghosts" pointerEvents="none">
```

## 关键设计决策

### D1. Provider 增量上报与既有门禁解耦

- `ProviderStreamEvent`（`src/agent/runtime/providers/types.ts`）新增 `tool-call-args-delta` 分支：`{ kind: 'tool-call-args-delta', callId, toolName, delta, partialJson }`。
- `AnthropicAdapter`：在 `content_block_start` 记录稳定的 `callId`（无供应商 `id` 时按单调自增序号派生，避免同轮复用 index 碰撞）与 `name`；仅当 `content_block_delta` 的 `delta.type === 'input_json_delta'` 且 `typeof delta.partial_json === 'string'` 非空时拼接并上报 `tool-call-args-delta`（若 `name` 尚未到达则先缓冲至 `pendingJson`）；完整 `tool-call` 仍在 `content_block_stop` 解析完整 JSON 后发出。
- `OpenAICompatibleAdapter`：在 `delta.tool_calls` 遍历中优先按 `index`、省略 `index` 时按 `id` 分桶；仅在 `acc.id` 与 `acc.name` 均齐备时立即发出 `tool-call-args-delta`（首片缺 `id` 或 `name` 时先缓冲至 `pendingArgs`，齐备后按稳定 `callId` 整段补发；全程缺 `id` 则在流结束 `tool-call` 之前按单调自增回退 ID 补发），确保 `callId` 全程稳定且 `deltas` 拼接结果严格等于 `partialJson`。完整 `tool-call` 仍在流结束统一发出。
- `ProviderRuntime`：在 `streamStep()` 与 `converse()` 中透传 `tool-call-args-delta`，不参与历史记录或工具调用累计，维持「参数收齐后才执行工具」的非流式门禁。

### D2. Mock Runtime 分段吐出机制

- 在 `MockRuntimeProviderOptions` 提供可选的 `streamToolArgs?: MockToolArgsStreamOptions`（含 `splitCallArgs`、`delayMs`、`onChunkEmitted`），并导出 `splitCreateElementsIntoChunks(call)`：按 `elements` 数组逐个元素切分的同时原样保留 `call.input` 上的全部其他属性与键序，确保全部分片拼接后与 `JSON.stringify(call.input)` 逐字节一致。
- `AppAssemblyOptions` 透传 `streamToolArgs`；浏览器演示模式（`App.tsx`）默认开启轻延迟分段吐出（支持 `?streamGhostDelayMs=` 覆盖），而 headless `eval:mock` 与直接调用 `createAppAssembly(store)` 的单测默认不启用，避免影响 36 题评测与存量测试。

### D3. 容错增量 JSON 虚影解析器（`src/agent/harness/streamingGhostParser.ts`）

核心数据结构 `StreamingGhostElement`：
- 节点虚影：`{ kind: 'node', key, callId, toolName, elementType: 'text' | 'shape', shapeKind?, position, size, text? }`
- 连线虚影（可选）：`{ kind: 'connector', key, callId, toolName, fromPoint, toPoint }`

解析与性能保护策略（无正则状态机扫描，不依赖 `JSON.parse` 整串成功）：
1. 入口严格校验 `typeof toolName === 'string' && typeof partialJson === 'string'`，并对 `partialJson` 总长度、`MAX_STREAMING_GHOSTS`（80 个虚影）及 `MAX_GHOST_TEXT_LENGTH`（120 字）设上限，永不抛异常。
2. 仅处理 `toolName === 'create_elements'` 或 `toolName === 'create_scene'`，其余工具直接返回 `[]`。
3. 单遍顶层属性扫描 `scanTopLevelProperties` + 游标式 `createIncrementalStreamingGhostParser()`：当同一 `callId` 的 `partialJson` 单调追加时仅从上次数组扫描游标续扫新增闭合项，无新增变化时跳过 React 状态更新，消除高频 token 分片下的 O(n²) 重扫。
4. `create_elements` 两遍映射：先收集全部 `text` / `shape` 节点及 `tempId` 几何，再遍历 `connector` 匹配两端节点，确保连线排在节点之前也能随同批节点一起生成连线虚影。
5. `create_scene` 占位映射：从顶层 `title`、`root` 及数组字段（`branches` / `events` / `specs` / `stats` / `rows` / `nodes` / `steps`）提取已闭合项生成网格占位虚影；该占位仅用于减少等待白屏，不承诺与 `layoutScene` 最终落库版式坐标完全一致。

### D4. 虚影状态生命周期与渲染隔离

- `useAgentHarness` 维护 `ghostsByCallRef` 与 `ghostParserRef`（按 `callId` 聚合）并派生扁平 `streamingGhosts` 状态：
  - `tool-call-args-delta`：经增量解析器更新该 `callId` 的虚影列表，仅当结果变化时触发 `setStreamingGhosts`；
  - `tool-finished`：按 `callId` 删除虚影与游标缓存（工具成功时真实元素已写入 store；校验失败或被用户拒绝时画布不变且虚影归零）；
  - `request` / `compaction` / `turn-finished` / `turn-aborted` / `turn-failed` / `error`、`stop()` 与 `consume()` 的 `finally`：无条件清空全部虚影与游标缓存，覆盖流抛错与上下文溢出压缩重试，杜绝异常路径残留。
- `CanvasView` 新增可选 `streamingGhosts?: readonly StreamingGhostElement[]`：
  - 仅在列表非空时渲染 `<g data-layer="streaming-ghosts" pointerEvents="none">`；
  - 支持 `rectangle` / `circle` / `diamond` / `triangle` / `hexagon` / `star` 与连线虚影轮廓；
  - 每个虚影使用 `data-role="streaming-ghost"` 与 `data-ghost-key={ghost.key}`（**严禁使用 `data-element-id`**，避免影响既有按 `[data-element-id]` 统计真实元素的测试与命中逻辑）；
  - 统一采用 40% 透明度（`opacity={0.4}`）与虚线轮廓（`strokeDasharray="6 4"`），视觉上与真实元素和 Dry-Run 预览区分开。
- `src/canvas/export.ts` 的临时层剔除清单同步追加 `'[data-layer="streaming-ghosts"]'`，确保导出 SVG/PNG 不含流式虚影。
