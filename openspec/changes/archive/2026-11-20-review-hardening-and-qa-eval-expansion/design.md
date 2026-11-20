# Design: 自审加固与 QA / Eval 扩展设计

## 1. PR-A 上下文输入与工作台加固
- **可关闭内联浮层**：记录 `dismissedTriggerKey`（由 `kind:startIndex:query` 构成）；`Escape`、外部点击或再次点击 `+` 均将当前内联触发记入 dismissed 态，避免 `inlineTrigger` 强制覆盖 `popupMode`。
- **键盘导航与 IME 兼容**：在 `ContextComposerBar` 中管理 `activeIndex`，支持 `ArrowDown` / `ArrowUp` / `Enter` / `Tab` / `Escape`；对 `.ctx-picker-search` 阻止原生 `<form>` 回车提交；对 textarea 监听 `event.nativeEvent.isComposing` 防止中文输入法选词回车误发送，并在浮层打开时将方向键/回车交由浮层处理。
- **中文 `@` 触发**：将 `detectInlineTrigger` 匹配规则调整为 `/(?:^|[^A-Za-z0-9._%+-])@([^\s@]*)$/`，既支持 `"请优化@支付网关"` 又避免误命中邮箱地址。
- **实时同步提及元素**：`AgentPanel` 仅持久化 `mentionedIds: readonly string[]`，通过 `useMemo` 实时从 `canvasElements` 派生显示列表；节点被删除后胶囊自动消失，节点改名后文案即时更新。`mentionHolder` 附带 `canvasId` / turn token 防止跨画布竞态，并在 `AgentPanel` 保留 `lastMentionedIdsRef` 供失败重试恢复。
- **安全导入画布**：抽离 `normalizeImportedCanvasPayload` 区分 `kind === 'agentic-canvas-repro'` 与普通 `CanvasDocument`，严格校验 `elements` 为非数组平面对象，保留 repro 不变量报错详情，补齐缺失的 `schemaVersion` 等标准字段，过滤非法 `selectedIds`，先 `store.reset` 再更新会话并用非阻塞 toast 反馈。

## 2. PR-B 供应商配置中心安全加固
- **CSRF 与代理边界防护**：`isWriteAllowed(context)` 接收 `remoteAddress` 与 `headers`：除本机回环校验外，拒绝携带 `x-forwarded-for` / `forwarded` 的代理转发写请求，校验 `Host` 为回环主机名，校验 `Origin` 为回环同源，校验 `Sec-Fetch-Site` 仅限 `'same-origin' | 'none'`；`PUT` 与非空 `POST /test` 强制要求 `content-type: application/json`。
- **零跨源密钥复用**：抽离 `canReuseExistingKey(current, presetId, protocol, baseURL)`，要求 `activePreset`、`protocol` 与 `new URL(baseURL).origin` 三者完全一致才允许留空复用已有密钥；跨预设或改源时，非免 Key 预设必须显式提交新密钥。
- **SSRF 防护**：`normalizeBaseURL` 拒绝凭据（`username`/`password`）、查询参数、哈希以及云元数据/链路本地/未指定 IP 与域名；`testConnection` 额外使用 `dns/promises.lookup` 校验解析结果非元数据地址、`redirect: 'error'`、16KB 截断错误响应并对回显消息清洗 `resolvedKey`。
- **上游选项隔离与测试隔离**：`getWebSearchOptions` 优先原子尊重 `WEB_SEARCH_*`，仅在 `deepseek` 或 `anthropic` 预设下安全复用；`getVisionOptions` / `getEmbeddingsOptions` 原子处理 `.env` 专用覆盖；新增 `ignoreStoredProviderConfig` 隔离单测与无头评测。
- **无卸载热切换**：移除 `<ActiveHarnessProvider>` 上的 `providerRevision` key，改为在 `useAgentHarness` 中用 `depsDirtyRef` 跟踪依赖变更，空闲时即刻重建、运行中则等待 turn 结束后平滑重建，保留工作台缩放/平移/草稿状态。

## 3. PR-C Harness 协议与并发护栏加固
- **Anthropic 协议严格交替**：`toAnthropicMessages` 遇到连续 `role: 'user'`（例如 `tool_result` 后紧接实时 Steering 文本）时将 content blocks 合并到上一条 `user` 消息中；`ProviderRuntime.injectSteer` 合并连续 `user` 文本并统一 `[实时纠偏]` 前缀。
- **级联删除保护无绕过**：`delete_elements.dryRun` 与 `CanvasStore` 对齐，先级联收集场景子元素，再收集附着在任一待删节点上的连线；`useAgentHarness` 对所有 `delete_elements` 调用在 `dryRunTool` 可用时始终先 dryRun，依据 `plan.deletes.length` 判定 `>= 3` 保护阈值，并在 `await dryRunTool` 后检查中止标志。
- **并行熔断配对与 `callId` 锁定**：`runBeforeToolCallWaterfall` 锁定 `callId: ctx.call.callId`；`runStepTurn` 在多工具 step 中途触发 `loop_detected` 时对同 step 剩余未执行 `tool_call` 补齐 `runtime.resume(call.callId, skippedResult)` 再输出 `guard-triggered` 与 `turn-finished(stopReason: 'loop_detected')`；跟踪 `stepHadError` 防止上游报错误判 `completed`。
- **Steering 与 Retry 一致性**：`SessionRecorder` 为 `steer-applied` 写入的 `user` 事件打标 `isSteer: true`，初始化 `initialLastInput` 时跳过 steer 事件以免覆盖原指令；对已中止或不支持 Steering 的运行时拒绝入队；turn 结束若有未消费 steer 则发出 `steer-dropped`。

## 4. 功能测试矩阵、无头评测与变异探针推进
- **Feature Matrix（32 -> 36）**：新增 `F2.7`、`F4.6`、`F4.7`、`F8.5`，绑定真实 Chromium Playwright 端到端用例（`mock-planner` 新增显式 `@` 提及目标解析与安全 `delete_elements` 意图，支撑端到端真机批量删除保护验收）。
- **AI Eval Suite（30 -> 36）**：扩展 `EvalTurnInput`（`mentionedIds`、`skillId`）与 `EvalCaseSetup`（`maxStepsOverride`、`plugins`），新增 6 道高价值评测题覆盖 `@` 提及零误伤、`/` 技能编排、批量删除安全护栏与 Harness 步数/熔断/中间件验证。
- **Mutation Probes（5 -> 8）**：扩展 `scripts/audit-test-gaps.ts` 核心模块列表与 `M6`/`M7`/`M8` 变异探针。
