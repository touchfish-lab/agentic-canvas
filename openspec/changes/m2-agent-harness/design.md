# M2 设计：Agent Harness 与 Loop Memory

## Context

M1 的 `AgentPanel` 内部已经有一条可工作的循环：消费 `AgentRuntime.converse`，收到 `tool-call` 后调用 `executeTool`，再 `resume`，直到 `turn-done`。它验证了接口，但把 loop、UI 状态、localStorage 快照混在一个组件里。

M2 需要同时解决：真实模型、多轮工具调用、可取消、可重试、上下文裁剪、per-canvas 记忆。继续在组件里加分支会让 M3 的撤销/协同/检索无法复用。

## Goals / Non-Goals

**Goals:**

- loop 从 UI 中解耦，可在 jsdom 之外用纯 TypeScript 测试。
- 一次 turn 的全部消息和 tool result 有明确归属，可序列化、可恢复、可压缩。
- 真实 provider 与 Mock 共用同一套事件；切换 provider 不修改面板。
- 画布上下文有 token 预算，不把全量文档塞入 prompt。

**Non-Goals:**

- 不在本 change 实现 C 的 update/delete/undo/diff；工具通过 `ToolRegistryFacade` 注入。
- 不做向量检索/embedding；先做结构化上下文与历史摘要。
- 不把 DSH 设为运行必需依赖；只做适配验证。

## Decisions

**M2-A · Harness 是唯一 loop 所有者。** `AgentHarness.send(text)` 创建 turn，消费 Runtime，执行工具并 resume；`AgentPanel` 只能 `send/stop/retry` 和订阅事件。禁止在面板内直接 `for await` Runtime。

**M2-B · 事件流而非共享可变状态。** Harness 向 UI 发出 `turn-started` / `text-delta` / `tool-started` / `tool-finished` / `turn-finished` / `turn-failed` / `turn-aborted`。UI 维持只读视图模型，不反向修改 harness 内部状态。

**M2-C · AgentSession 采用 append-only event log + 派生视图。** 原始事件包括 user、assistant、tool-call、tool-result、error、episode、turn；UI 视图和模型上下文都从 events 派生。压缩只生成摘要事件（shadow），不删除原始事件。

**M2-D · per-canvas 命名空间。** session 键为 `ac::agent::session::v1::<canvasId>`；画布切换加载对应 session，新建画布创建新命名空间。M1 的 thread 快照只做迁移兜底，不继续写入。

**M2-E · 上下文优先级。** `SelectedElements` > `NearbyElements` > `CanvasSummary` > `HistorySummary`。超预算时先裁历史，再裁附近元素，最后压缩摘要；选中元素永不静默丢弃。

**M2-F · Provider 适配。** 每个 provider 把原生 tool call 翻译成统一的 `tool-call` 事件；文本流合并为 `text-delta`；工具结果通过 `resume` 回传。OpenAI 兼容与 Anthropic 的差异封装在 adapter，不进入 harness。

**M2-G · 取消与重试。** Harness 保存 AbortController；`stop()` 触发 `turn-aborted`，不再 resume 未完成工具；重试创建新 turn，保留用户消息、丢弃未完成 assistant/tool 记录。

**M2-I · 轻量 HarnessPlugin，而不是自建 DI 容器。** 插件只实现 `onEvent(event)`，用于 telemetry、memory recorder、context 观察；不接管 Runtime、不改变事件顺序。真正的 provider/memory/context 仍通过显式依赖注入，避免把 3 人项目做成插件框架。

**M2-H · DSH 适配 spike。** 先写一个只读适配器验证事件/工具调用映射；若 DSH 的 loop 与本地 `AgentHarness` 重叠，则只把 DSH 当 Runtime provider，不接管本地 memory。

## Risks / Trade-offs

- [真实模型 tool call 参数分片] → tool-call 回合使用非流式聚合，文本回合流式；adapter 做统一。
- [记忆无限增长] → 原始记录上限 + 摘要 + token 预算；超限删除最旧的低优先级摘要，不删除当前 turn。
- [provider 差异导致协议漂移] → 统一事件 fixture 测试，harness 不出现 provider 名称分支。
- [DSH 集成范围失控] → 先 spike，不阻塞主链路；DSH 不可用则继续 OpenAI/Anthropic。
- [M1 UI 与新 harness 状态冲突] → 先以 Mock 适配 harness，UI 行为回归测试通过后再接真实 provider。

## Migration Plan

1. 新增 AgentSession/harness 类型与单元测试，不动 UI。
2. `AgentPanel` 改为 harness 订阅者；Mock 下保持 M1 行为。
3. 迁移 M1 thread 快照到 `memory::<canvasId>`（读取旧键一次，写新键）。
4. 接入真实 provider，保留 Mock 开关。
5. 手工验收通过后删除 `AgentPanel` 内的旧 loop。

## Open Questions

- DSH 是否提供稳定的 tool-call 事件与 resume 语义；spike 后决定是否进入正式实现。
- 真实 provider 的 tool-call 是否统一走非流式聚合；按 OpenAI/Anthropic 实测调整。
- 摘要由模型生成还是规则模板；M2 先用规则模板，避免额外调用。
