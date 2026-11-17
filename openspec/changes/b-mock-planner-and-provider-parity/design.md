# 设计说明: 离线智能动态规划 Mock Runtime、压缩元素 ID 保真与三供应商可替换性验证

## 1. MockRuntime 动态轮次规划机制

1. `MockRuntimeProviderOptions` 提供可选 `planTurn?: MockTurnPlanner`，由 `createMockRuntimeProvider(options)` 传入 `MockRuntimeImpl`。
2. `MockRuntimeImpl` 维护状态位 `hasExplicitScript`：
   - 调用 `load(script)` 时将 `hasExplicitScript` 置为 `true` 并复制脚本快照，`converse` 按原有静态脚本逐项回放，保障所有既有单测与显式脚本场景行为一致。
   - 当未显式调用 `load(script)` 且存在 `planTurn` 时，`converse(input)` 启动 `planTurn({ input, episode, callTool })` 异步生成器：
     - `callTool(call)` 先将 `call.callId` 写入 `session.awaitingCallIds`，向外触发 `{ kind: 'tool-call', call, episode }` 事件，再挂起等待 `waitForResume(session, call.callId)` 返回真实 `ToolExecutionResult` 并交回规划器，支持规划器依据真实工具输出动态决定后续工具调用或文本说明。
     - 规划器产出的 `say` 步骤仍按 8 个 code point 分片输出 `text-delta` 与 `text-done`，保持流式切分及增补平面字符边界完整。

## 2. 离线智能动态规划器（`createSmartMockPlanner`）

`createSmartMockPlanner({ getSnapshot })` 在每轮对话开启时读取实时 `CanvasStoreSnapshot`，依据以下优先级确定性路由：

1. **版本总结与多人归因汇报**：命中“总结/汇报/谁改/变更/历史/归因/改动”等指令时，调用只读工具 `summarize_canvas_history`（按关键词细分 `who-changed-what` / `version-summary` / `report-copy` / `all`），输出携带真实受影响元素 ID（反引号格式便于点击定位）的自然语言汇总。
2. **画布内容与选区问答**：命中“有什么/有哪些/解释/介绍/几个元素”等查询指令时，优先读取 `snapshot.selection` 解释选中元素的类型、文案与 ID；未选中时概括全画布可见元素数量、连线数量与代表元素 ID，零写库改动。
3. **结构体检与一键修复**：命中“体检/检查/诊断/孤立/重叠/重复/健康”时调用只读工具 `inspect_canvas`；若语句同时要求修复或来自体检面板修复提示，则依据检测报告与画布拓扑依次调用 `connect_elements` 补齐连线、`arrange_elements` 拉开重叠间距、`update_elements` 补全空白图形文案。
4. **节点连线与版面整理**：命中“连接/连线/串联”调用 `connect_elements`；命中“整理/排布/排列/网格/横向/纵向”调用 `arrange_elements`。
5. **元素检索**：命中“搜索/查找/定位/找一下”提取关键词调用 `search_elements`，将匹配结果与可点击元素 ID 呈现给用户。
6. **结构化场景**：遵循 `guardSceneRouting` 规则路由至 `create_scene`（`product-mindmap`、`editorial-poster`、`comparison-table`、`timeline`）；当非空画布触发中心区域占用校验拒绝时，规划器接收失败工具结果并自动在现有元素最下缘 `maxBottom + 100` 补充一组防重叠节点与连线。
7. **流程图与默认生成**：画布为空时生成标准 6 元素三步流程图以保障既有端到端验收；画布非空时根据已有元素包围盒计算 `maxBottom + 100` 安全纵坐标，在下方追加不重叠的新流程组。

## 3. 长会话压缩元素 ID 置顶保真

`src/agent/context/compaction.ts` 中的 `summarizeMessages(messages, maxTokens)` 在拼装摘要文本前，依次扫描待压缩消息正文与 `assistant.toolCalls` 序列化文本中的 `/\bel-[A-Za-z0-9_-]+\b/g` 元素标识，按出现顺序去重并截取前 24 个；若存在有效 ID，在摘要首行插入 `历史涉及元素: el-...`，随后再接常规对话与工具日志。当 `truncateSummary` 因预算上限截断尾部字符时，历史涉及的元素 ID 仍稳固保留于摘要顶部。

## 4. 三供应商可替换性自动化验证

`src/agent/runtime/__tests__/provider-parity.test.ts` 使用同一 `createAppAssembly(store, { runtimeProvider, runtimeConfig })` 与 `AgentPanel` 渲染闭环，结合真实 `CanvasStore` 与 `ToolRegistry`：

- `mock`：离线智能规划器驱动两轮对话；
- `openai-compatible`：通过本地 Node `http.createServer` 启动真实 HTTP SSE 端点（`/chat/completions`），接收并校验携带 `tools` 与工具结果回传的两步请求；
- `anthropic`：通过本地 Node `http.createServer` 启动真实 HTTP SSE 端点（`/messages`），发出含 `thinking_delta` + `signature_delta` 的思考内容块与 `tool_use`，并校验第二步请求中自动回传完整带签名的 `thinking` 块。

三套 Runtime 均无需改动面板代码即可完成“第 1 轮创建三节点带连线流程 → 第 2 轮调用 `summarize_canvas_history` 汇报变更”，验证画布元素数、连线连通性、事务归因与历史汇总响应全部一致。
