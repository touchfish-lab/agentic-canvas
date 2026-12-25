# Design: 聊天正文与事实回执解耦及 Ask 只读权限模式

## D1. 单源只读工具白名单（`src/tools/read-only.ts`）

- 将只读工具集合收敛为单源常量 `READ_ONLY_TOOL_NAMES`（`search_elements`、`inspect_canvas`、`summarize_canvas_history`、`web_search`、`research_web`、`research_brief`、`analyze_reference`），提供 `isReadOnlyToolName(toolName)` 供 Runtime 工具裁剪、Harness 拦截与评测评分器共同引用，消除重复定义。

## D2. 显式 `CanvasWriteMode`（`'edit' | 'ask'`）三道物理防线

- `WorkbenchPreferences` 新增持久化字段 `writeMode: CanvasWriteMode`（默认 `'edit'`，损坏或未知值回退 `'edit'`）。
- `ComposerControls.tsx` 新增 `CanvasWriteModeSelect`，在 `WorkbenchControls` 内与模型选择器、思考强度选择器并排展示，运行中（`busy`）禁用切换。
- 当 `writeMode === 'ask'` 时生效三道物理防线：
  1. **协议层裁剪**：`ProviderRuntime.tools()` 与 `buildRequest()` 仅向模型下发 `isReadOnlyToolName(def.name)` 命中的只读工具；
  2. **中间件拦截**：`assembly.ts` 的 `beforeToolCall` 钩子直接拒绝所有非只读工具调用（含 Mock 或模型幻觉拼出的写工具名），返回可读中文提示；
  3. **存储写闸门**：`EditReceipt` 构造时接收显式布尔标志 `readOnly: true`，`canApply(tx)` 对一切 `origin === 'agent'` 的事务返回 `false`，`storePortFor.apply` 抛出 `ToolExecutionAbort` 拦截落盘。
- `createSmartMockPlanner` 同步支持 `readOnly` 选项，在 Ask 只读模式下不发起任何写工具调用。

## D3. `EditReceipt` 收敛为纯客观的真实事务事实核对器

- 移除 `src/agent/quality/receipt-language.ts` 与 `src/agent/quality/receipt-graph.ts`，精简 `src/agent/quality/receipt-facts.ts` 保留 `differences`、`sceneChanged`、`sceneLabel` 纯客观函数。
- `EditReceipt` 不再解析用户输入自然语言，不再持有 `intent` 分类或隐式 `repair` 重试状态：
  - 保留 `captureCommit`、`record`、`deletedIds`、`hasNewConnector`、`hasRejectedMindmap`、`canApply`、`revokeWrites`；
  - 新增 `summarize(): FactReceiptSummary`，基于 `before` / `after` 文档与同步观测到的真实 `CanvasStore` 提交事务生成客观变更清单，自动剔除伪造事务、重入事务及提交后又被人工覆盖的对象；
  - `finish(reply)` 永远原样保留 `reply`，仅附加结构化事实摘要与必要的结构化思维导图超限提示（源自工具返回的结构化 `mindmapOverflow`）；
  - `settle()` 仅在轮次中途中断且已存在真实落盘改动时生成简明已落盘事实提示，零改动时不再凭空注入「本轮未改变画布。」。
- `ProviderRuntime.streamStep()` 移除 `if (!verification)` 缓冲吞正文逻辑、「正在核对修改。」伪进度文案与正则驱动的 `repair` 自动重试，始终实时透传 `text-delta`。

## D4. 门禁与契约迁移

- 新增 `scripts/check-receipts.mjs` 作为 `npm run test:receipts` 的正式执行入口，集中运行解耦后的全部回执与 Ask 只读权限单测；不修改已归档的 `openspec/changes/archive/` 历史文件。
- 同步更新 `e2e/specs/verified-edit.spec.ts` 与 `e2e/specs/f9-ux-audit/issue-165-provider-error-guidance.spec.ts` 至解耦后的新契约（本地严格仅做静态与矩阵校验，真机运行交由 PR CI）。
