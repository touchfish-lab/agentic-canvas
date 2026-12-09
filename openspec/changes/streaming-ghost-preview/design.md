# Design: streaming-ghost-preview

## 架构总览

```
SSE / Mock 分片
  ├── AnthropicAdapter (input_json_delta)  ──┐
  ├── OpenAICompatibleAdapter (arguments) ──┼──> ProviderStreamEvent('tool-call-args-delta')
  └── MockRuntime (chunked tool args)     ──┘        │
                                                     ▼
                                     AgentEvent('tool-call-args-delta')
                                                     │
                                                     ▼
                                     HarnessEvent('tool-call-args-delta')
                                                     │
                                                     ▼
                           parseStreamingToolGhosts(toolName, partialJson)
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
- `AnthropicAdapter`：在 `content_block_start` 记录 `acc.id` 与 `acc.name` 后，每次收到 `content_block_delta` 且 `delta.type === 'input_json_delta'`、`partial_json` 非空时，先拼接 `acc.json += jsonDelta`，再 `yield` 一条 `tool-call-args-delta`。完整 `tool-call` 仍在 `content_block_stop` 解析完整 JSON 后发出。
- `OpenAICompatibleAdapter`：在 `delta.tool_calls` 遍历中先合并 `id` / `name` 与 `arguments`，当 `argDelta !== ''` 时 `yield` 一条 `tool-call-args-delta`（若某些兼容服务首片尚未带 `name`，仍携带当前已累计的 `toolName`，消费方在拿到完整名后即可识别）。完整 `tool-call` 仍在 `finish_reason === 'tool_calls'` / 流结束时统一发出。
- `ProviderRuntime`：在 `streamStep()` 与 `converse()` 中透传 `tool-call-args-delta`，不参与历史记录或工具调用累计，维持「参数收齐后才执行工具」的非流式门禁。

### D2. Mock Runtime 分段吐出机制

- 在 `ScriptedRuntime` / `MockStep` 上提供可选的 `argsChunks?: readonly string[]` 字段以及可选全局选项 `streamToolArgsChunks`（按元素边界切分或显式分片数组），当某步工具调用配置了分片或启用分段流式时，先逐片发出 `tool-call-args-delta`（中间可 `await` 微任务 / 可配置延迟以便 UI 与测试观察中间帧），最后再发出完整 `tool-call`。
- 不传分片配置时，既有脚本与 `createSmartMockPlanner` 行为默认完全兼容，避免影响 36 题 `eval:mock` 与存量单测。

### D3. 容错增量 JSON 虚影解析器（`src/agent/harness/streamingGhostParser.ts`）

核心数据结构 `StreamingGhostElement`：
- 节点虚影：`{ kind: 'node', key, callId, toolName, elementType: 'text' | 'shape', shapeKind?, position, size, text? }`
- 连线虚影（可选）：`{ kind: 'connector', key, callId, toolName, fromPoint, toPoint }`

解析策略（状态机扫描，不依赖 `JSON.parse` 整串成功）：
1. 仅处理 `toolName === 'create_elements'` 或 `toolName === 'create_scene'`，其余工具直接返回 `[]`。
2. 通用扫描原语：
   - `findTopLevelPropertyValueStart(json, key)`：在顶层对象 `{ ... }` 内按 JSON 词法状态机跳过字符串字面量（正确处理 `\"`、`\\` 等转义与字符串内部的 `{}`/`[]`/`:`），定位指定属性名对应的冒号后首个非空白字符索引；
   - `extractCompleteArrayItems(json, arrayStartIndex)`：从 `[` 起扫描直接子元素，每当对象 `{...}`、数组 `[...]` 或字符串 `"..."` 在顶层深度完整闭合且字符串未截断时，调用 `JSON.parse` 提取该项，遇到截断/语法错误静默跳过并停止继续向后猜。
   - `extractCompleteStringField(json, key)`：提取顶层已闭合的字符串字段（如 `create_scene` 的 `title`、`root`）。
3. `create_elements` 映射：
   - 从 `"elements"` 数组中逐个取出已闭合的对象项；
   - `kind === 'text' | 'shape'` 且具备合法有限坐标与正尺寸时生成节点虚影（保留 `tempId` 用于同批连线解析）；
   - `kind === 'connector'` 且 `fromTempId`、`toTempId` 均已出现在同批节点虚影中时，计算起止中心点并生成连线虚影（可随同批节点一起流式生长）。
4. `create_scene` 映射：
   - 从顶层 `title`、`root` 以及数组字段 `branches`、`events`、`specs`、`stats`、`rows` 中提取已闭合的项，分配稳定、无重叠的占位矩形坐标与尺寸，使场景构建期间也能边生成边出现虚影占位框。

### D4. 虚影状态生命周期与渲染隔离

- `useAgentHarness` 维护 `ghostsByCallRef`（`Map<string, readonly StreamingGhostElement[]>`）并派生扁平 `streamingGhosts` 状态：
  - `tool-call-args-delta`：调用 `parseStreamingToolGhosts(event.toolName, event.partialJson, event.callId)` 更新该 `callId` 的虚影列表；
  - `tool-finished`：删除对应 `callId` 的虚影（工具成功时真实元素已写入 store；校验失败或被用户拒绝时画布不变且虚影归零）；
  - `turn-finished` / `turn-aborted` / `turn-failed` / `error`：清空全部未收尾的虚影，杜绝异常路径残留。
- `CanvasView` 新增可选 `streamingGhosts?: readonly StreamingGhostElement[]`：
  - 仅在列表非空时渲染 `<g data-layer="streaming-ghosts" pointerEvents="none">`；
  - 每个虚影使用 `data-role="streaming-ghost"` 与 `data-ghost-key={ghost.key}`（**严禁使用 `data-element-id`**，避免影响既有按 `[data-element-id]` 统计真实元素的测试与命中逻辑）；
  - 统一采用 40% 透明度（`opacity={0.4}`）与虚线轮廓（`strokeDasharray="6 4"`），视觉上与真实元素和 Dry-Run 预览区分开。
- `src/canvas/export.ts` 的临时层剔除清单同步追加 `'[data-layer="streaming-ghosts"]'`，确保导出 SVG/PNG 不含流式虚影。
