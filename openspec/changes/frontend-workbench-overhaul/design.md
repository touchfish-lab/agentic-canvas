# Design: 前端智能画布工作台全面升级

## Context

本项目已具备完善的底层基础架构：
- `CanvasStore` 遵循归因事务流唯一写入路径（`origin`、`actorId`、`episode`、`hlc`、`reverts`）；
- `ToolRegistry` 已支持 `execute` 与 `dryRun` 双路径；
- `provider-proxy` 在服务端透明转发请求体与 SSE 响应流。

本次升级聚焦将上述底层能力全面释放到前端工作台体验中，同时严格遵守仓库边界：不更改 `src/shared/` 目录中的任何接口文件。

## Decisions

### D1 · 零 `src/shared/` 改动的跨层扩展策略
- **思考强度配置透传**：利用 `RuntimeConfig.options?: Readonly<Record<string, unknown>>` 传递 `thinkingEffort`（`'off' | 'low' | 'medium' | 'high'`）。`createOpenAICompatibleProvider` 与 `createAnthropicProvider` 从 `deps.config.options?.thinkingEffort` 解析合法档位并注入 `ProviderRuntime`。
- **历史事务水合**：在 `src/canvas/store.ts` 内为 `CanvasStoreImpl` 增加 `replaceTransactions(transactions)` 方法并导出辅助函数 `hydrateStoreTransactions(store, transactions)`，在不改变 `src/shared/store.ts` 接口定义的情况下，实现启动恢复与切换画布时的事务流恢复。

### D2 · 单一 `useAgentHarness` 会话状态源共享
- 在 `App.tsx` 中提升并持有唯一的 `useAgentHarness(panelDeps, activeSession?.id)` 控制器实例（受 `conversationKey`、`agentMode`、`thinkingEffort` 与有效模型名联动管理），将其状态与操作方法通过外部控制器属性透传给 `AgentPanel`。
- 因此无论用户在右侧协作舱的「AI 协作」标签页内发起同屏对话，还是在宽屏对话视图操作，都操作同一套会话事件流与 `AgentSession` 存储键，绝不产生双实例竞争或状态错乱。

### D3 · 事务重演与字段级 Diff 推导引擎（`src/canvas/auditTrail.ts`）
- 按时间正序维护一份轻量级 `replayElements` 元素字典，逐条遍历 `AttributedTransaction`：
  - 若遇到未被 200 条会话窗口截断前已存在的基线元素被修改或删除，则先用 `currentElements` 回填可参考字段兜底；
  - 每次 `create` / `update` / `delete` 均计算结构化字段对比（文案、位置、尺寸、图形种类、连线标签与锚点、填充与描边颜色），并在 `delete` 时保留删除前的元素可读名称；
  - 解析所有未失效的 `reverts` 反向事务，为原始事务与所在 `episode` 标记 `reverted` 状态；
  - 自动折叠 800ms 内同一用户对相同元素的连续位移微调事务，保持时间轴清爽可读。

### D4 · 多供应商推理强度协议映射
- **OpenAI 兼容**：当 `thinkingEffort` 非 `'off'` 时，请求体附加 `reasoning_effort: thinkingEffort`；SSE 流中读取 `delta.reasoning_content` 或 `delta.reasoning`，输出 `thinking-delta`。
- **Anthropic**：当 `thinkingEffort` 非 `'off'` 时，映射预算 `low -> 2048`、`medium -> 8192`、`high -> 16384`，请求体注入 `thinking: { type: 'enabled', budget_tokens }` 并将 `max_tokens` 提升至 `Math.max(this.maxTokens, budgetTokens + 2048)`；SSE 流中解析 `delta.type === 'thinking_delta'` 输出 `thinking-delta`。
- **Mock 模式**：通过 `getThinkingPrelude` 提供预置思考轨迹生成能力，在开启思考强度档位后触发离线可测的思考折叠块。
