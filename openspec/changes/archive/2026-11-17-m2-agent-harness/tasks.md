# M2 · Agent Harness 与 Loop Memory:任务清单

> 前置：M1 收口（画布/Mock/首工具 E2E 通过）。本 change 只负责 B 线 harness、memory、context 与 provider；C 线工具/undo 由后续 `m2-p0-tools` 承载。

## 1. Harness 边界

- [x] 1.1 (B) 定义 `AgentHarness` 接口、事件与错误类型：`send/stop/retry`，事件 `turn-started/text-delta/tool-started/tool-finished/turn-finished/turn-failed/turn-aborted`
- [x] 1.2 (B) 从 `AgentPanel` 抽出 loop，面板只订阅 harness 事件；Mock 下保持 M1 行为
- [x] 1.3 (B) 实现取消：AbortController、未完成 tool-call 不再执行、`turn-aborted` 可区分
- [x] 1.4 (B) 实现重试：保留用户消息、丢弃未完成 assistant/tool 记录、新 turn
- [x] 1.5 (B) vitest：纯 TS 驱动 Mock Runtime，断言事件顺序、executeTool 参数、resume 次数

- [x] 1.6 (B) HarnessPlugin 事件扩展点：插件只观察事件，不改写事件顺序；telemetry/memory/context 可后置接入

## 2. AgentSession / Loop Memory

- [x] 2.1 (B) 定义 per-canvas AgentSession event 模型：user/assistant/tool-call/tool-result/error/episode/turn
- [x] 2.2 (B) 实现 AgentSession append-only 存储 + token 预算；压缩策略先裁历史、再裁附近元素
- [x] 2.3 (B) 持久化键 `ac::agent::session::v1::<canvasId>`；迁移 M1 thread 一次
- [x] 2.4 (B) 切换/新建画布时加载/隔离记忆；刷新恢复
- [x] 2.5 (B) vitest：命名空间隔离、超预算压缩、损坏数据兜底、刷新往返

## 3. Context Builder

- [x] 3.1 (B) 实现 `CanvasSummary`、`SelectedElements`、`NearbyElements`、`HistorySummary`
- [x] 3.2 (B) token 预算与优先级：选中 > 附近 > 摘要 > 历史
- [x] 3.3 (B) 与 A 的 CanvasStore 快照/瞬态对接；不直接读 DOM
- [x] 3.4 (B) vitest：选中优先、大画布裁剪、历史按 episode 摘要、provider 无关结构
- [x] 3.5 (B) ContextBuilder → AgentHarness → ProviderRuntime system context（4000 chars 预算）
- [x] 3.6 (B) ContextSnapshot 落 session；工具执行后按 step 刷新 provider system
- [x] 3.7 (B) Canvas history 只保留 user origin；Agent 变更统一走 session tool history
- [x] 3.8 (B) token meter：CJK/ASCII 估算、模型 contextWindow、output/tools reserve
- [x] 3.9 (B) P4 compaction shadow：超预算旧历史 summary、compaction session 事件、当前 turn 不压缩
- [x] 3.10 (B) 预算硬兜底：工具结果裁剪、旧历史让位、仍超限返回 `context_budget_exceeded` 且不调用 provider
- [x] 3.11 (B) request trace：provider/model/tools/contextHash/contextWindow/estimatedTokens 写入 session
- [x] 3.12 (B) durable compaction checkpoint：compaction 事件 shadow 旧事件，后续 history 从 checkpoint 派生
- [x] 3.13 (B) DSH 风格 thresholdRatio=0.8 / retainRatio=0.16 / token tail / 64k headroom
- [x] 3.14 (B) LLM compaction checkpoint（结构化 summary，失败回退确定性摘要）
- [x] 3.15 (B) provider context overflow：先强制 summary，失败再丢弃旧历史重试
- [x] 3.16 (B) SessionSurface：model-visible surface、compaction checkpoint 插入旧范围、UI/history 从 surface 派生
- [x] 3.17 (B) Compaction transaction：compaction-start / summary / compaction-end
- [x] 3.18 (B) RequestAssembler：system/tools/messages/contextHash/budget trace 冻结
- [x] 3.19 (B) SystemPromptAssembler：有序 section、空 section 过滤、确定性拼接
- [x] 3.20 (B) StepPlanner：compaction + request 组装集中到一次 step plan
- [x] 3.21 (B) Harness 注入 StepPlanner；ProviderRuntime 不再硬编码 planner
- [x] 3.22 (B) StepPlanner 可由 AgentHarnessDeps 配置，便于 pre-step/测试替换
- [x] 3.23 (B) ToolResultPruner：压缩前独立裁剪旧的大工具结果
- [x] 3.24 (B) AgentHarness 驱动 SteppableRuntime：prepareStep → streamStep → tool → resume → 下一 step

## 4. 真实 Runtime

- [x] 4.1 (B) `openai-compatible` adapter：原生 tools、文本流、tool-call 聚合、错误映射
- [x] 4.2 (B) `anthropic` adapter：tool_use、文本流、tool result resume、错误映射
- [x] 4.3 (B) 服务端代理持有 API key；浏览器不接触 key；Mock 仍为默认离线模式
- [x] 4.4 (B) provider fixture 测试：统一事件序列、工具参数、失败/取消
- 备注: Vite dev/preview middleware 已接 `/api/openai|anthropic`; fake OpenAI 上游验证了 tool call + 多轮 history, 真实 key 手工验收仍待做。
- [x] 4.5 (B) DSH 适配 spike：验证 tool-call/resume 语义；结论回写本 change，不阻塞主链路（见 `dsh-spike.md`：事件可映射，但 DSH 自带 loop/session/压缩，不能作为 `AgentRuntime` 接入，M2 不动依赖）

> 4.3 的 server proxy handler 已具备，HTTP 进程接线与真实 key 验证仍待做。

## 5. Panel 集成

- [x] 5.1 (B) `AgentPanel` 改为 harness 视图：消息、执行记录、停止、重试
- [x] 5.2 (B) 模型选择/模式标识与 Mock/真实切换；错误提示不暴露 key（模式标识与交互式切换随 PR #37 落地，见 issue #39）
- [x] 5.3 (B) 每张画布独立记忆；切换画布不串消息
- [x] 5.4 (B) 回归 M1 手工链路；更新相关 jsdom 测试（`m1-e2e.test.tsx` 在 M2 代码上仍通过，见 `verification.md`；面板侧补「停止」「重试」两条 jsdom 用例）

## 6. 验收

- [x] 6.1 (B) Mock harness E2E：文本 + tool-call + resume + 事件断言
- [x] 6.2 (B) 真实 provider 手工/受控验证：自然语言 → 工具调用 → 画布更新（DeepSeek 经 `/api/openai` 代理跑通，记录见 `verification.md`）
- [x] 6.3 (B) 取消、失败重试、刷新恢复、画布切换四条路径手工验证（四条路径的 jsdom 证据见 `verification.md`；取消与重试的两处缺口由 issue #46 修复）
- [x] 6.4 (A/C) 评审 harness 接口与 shared 改动；确认与 `m2-p0-tools` 的接口一致
  - **A 侧已确认(2026-11-06)**：`src/shared/` 的四处加性改动（`AgentEvent` 的 `request`/`compaction`、`ConversationInput` 的 `history`/`context`/`contextHash`、`AgentRuntime.updateContext?`、`AgentErrorCode`/`RuntimeConfig` 预算字段）与后续 `transaction.ts` 的 `reverts?`，逐项确认向后兼容，详见 `design.md`「Shared 公共契约变更」一节。另含 `shared/element.ts` 的 `ShapeKind` 扩展（`hexagon`/`star`，见 `design.md:54`）。
  - **A 侧已确认**：`ToolRegistryFacade` / `ToolExecutionContext` / `ToolStorePort` 与 `m2-p0-tools` 冻结的契约一致。
  - **B 侧已同意(2026-11-06,PR #51 review)**：核过代码并同意 `reverts?` 保留。
  - **C 侧已签字(2026-11-16,issue #59,@szzhangkkk)**：`reverts?` 保留——它是 `transaction.ts` 的加性可选字段，向后兼容；撤销/重做按事务前后差异生成逆向 patch 并作为 `origin: 'user'` 事务提交，经 `reverts` 关联目标事务，context 构建时跳过这些事务（`src/agent/context/build.ts:128`、`:140`），不当作「用户编辑」事实注入；归属上仍属事务层，不影响 `m2-p0-tools` 已冻结的三处接口。C 侧无保留意见。

## 7. 自审整改(issue #38,随 PR #37 合入)

- [x] 7.1 (B) Runtime 取消信号贯通到 provider;AbortError 映射为 `aborted`
- [x] 7.2 (B) 流截断与非法工具入参显式报错(OpenAI `[DONE]`/`finish_reason`、Anthropic `message_stop`、SSE 多行 data 与 body cancel)
- [x] 7.3 (B) 压缩摘要取裁剪前原文;兜底裁剪不丢历史;LLM summary 后移切点时补确定性摘要
- [x] 7.4 (B) 会话历史 tool 配对、payload 逐 kind 校验、写失败保留 dirty、迁移落盘后再删旧键
- [x] 7.5 (A) 空画布覆盖层不吃指针事件、撤销保留 transactions、拖拽钳制与陈旧提交保护、IME 组合态与光标置尾
- [x] 7.6 (A/C) `src/shared/store.ts` 的 `reset` 可选参数需三人同意后合入
  - **已合入 main**（随 #37，`3035850`）。A 侧确认该改动为加性、可选参数，向后兼容；生产代码中 `keepTransactions` 已无调用方（撤销改为事务级逆向事务），当前仅保留为「外部快照恢复」的兼容入口。
  - **测试覆盖已补**：PR #49 新增事务级撤销路径的 history 用例；原有的 `reset` 路径用例改为标注「快照回滚（keepTransactions）」以明确其兼容性质。
  - **C 侧已签字(2026-11-16,issue #59,@szzhangkkk)**：`keepTransactions` 保留，作为「外部快照恢复」的兼容入口；生产代码零调用方，仅测试用它模拟快照回滚语义，删除要连带改 7 处用例、收益不成正比；保留为文档化的兼容参数，不新增调用。C 侧无保留意见。
- [x] 7.7 (B) 工具执行前复查取消、装配层画布代际守卫(切换/重置后拒绝旧 turn 的写入)、切画布收起内联编辑器、scale 下限与模型名空串处理
- [x] 7.8 (B) 上下文预算与真实 prompt 对齐(pretty JSON + 身份开销)、目录不再重复选中元素、`omitted` 上报、connector 携带端点且不污染 bounds/距离
- [x] 7.9 (B) 刷新后 running 记录按 turn 事件收尾、执行记录 affectedIds 兜底、dryRun 删除计入级联连线、runtime 按 identity 清理取消信号
