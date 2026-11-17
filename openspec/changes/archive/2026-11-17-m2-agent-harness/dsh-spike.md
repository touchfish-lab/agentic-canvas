# DSH 适配 spike（任务 4.5）

> 结论先行：**DSH 在语义上可以映射到我们的 `AgentHarness` 事件模型，但它本身就是一个完整的 harness（自带 loop、session 存储、压缩、工具注册表），不能作为 `AgentRuntime` 塞进现有 `AgentHarness` 下面。M2 不接入，主链路继续走 openai-compatible / anthropic 适配器。**

## 一、被验证的对象与版本

2026-11-06 从 npm 拉取（`npm pack`，只在 /tmp 解包阅读，未进仓库依赖）：

| 包 | 版本 | 作用 |
| --- | --- | --- |
| `@deepseek-ai/dsh` | 0.2.2-rc.1 | CLI（profile 启动、插件管理），90 个依赖 |
| `@deepseek-ai/dsh-session` | 0.0.1-rc.1 | 事件溯源 session store（`turn/*`、`tool/*`、`assistant/*`） |
| `@deepseek-ai/dsh-tools` | 0.0.1-rc.1 | 工具注册表与执行流水线（`ctx.tools`） |
| `@deepseek-ai/dsh-headless` | 0.0.1-rc.1 | one-shot runner：`dsh --profile headless "task"` |

注意：npm 上 `deepseek-harness` 这个名字（0.0.1，581 B）是**第三方占位包**，描述写着 "Reserved package name … real package will be published here"，不能拿来接。真正的发行物是 `@deepseek-ai/*` scope。

## 二、事件映射（`dsh-session` 的 `SessionEventMap` → 我们的 `HarnessEvent`）

| DSH 事件 | 载荷要点 | 我们的对应 | 映射结论 |
| --- | --- | --- | --- |
| `turn/start` | `{ turn: number }` | `turn-started` | 直接映射；DSH 的 turn 是自增整数，我们是字符串 turnId，需要一层 id 映射 |
| `step/start` / `step/end` | `{ turn, step }` | `episode-started`（近似） | DSH 的 step = 一次模型调用 + 它请求的工具执行，与我们的 episode 概念对齐但不完全等价 |
| `user/message` | `UserMessage`（含 `source` 区分人类输入 / `agent.inject()` / goal 续跑） | `turn-started.input` | 我们的用户消息挂在 turn 上，DSH 是独立事件；重试去重需要多读一个事件，而不是靠 turn 的 `retry` 标记（见 PR #47） |
| `assistant/chunk` | `{ turn, step, chunk: StreamChunk }` | `text-delta` | `chunk` 是供应商流块，需要按类型分流（文本/工具参数增量） |
| `assistant/message` | `{ turn, step, message, usage? }` | `text-done` + `request` 里的 token 统计 | usage 与消息同事件，比我们拆到 `request` 更紧凑 |
| `tool/call` | `{ turn, step, callId, name, arguments: string }` | `tool-started`（带 `ToolCall`） | `arguments` 是**未解析的 JSON 字符串**，要在适配层 `JSON.parse` 并做 schema 校验（我们对非法入参已显式报错） |
| `tool/result` | `{ turn, step, message: ToolResultMessage, error?, meta? }` | `tool-finished`（带 `ToolExecutionResult`） | `callId` 配对语义一致；`error.code` 可映射到我们的错误码 |
| `turn/end` | `{ turn, reason }`，reason ∈ `completed` / `aborted` / `blocked` / `error` / `max-tokens` / `interrupted` | `turn-finished` / `turn-aborted` / `turn-failed` / `error` | 比我们更细：`blocked`、`max-tokens`、`interrupted` 我们没有对应事件，适配必须做有损合并 |
| `request/header` / `request/context` | 请求头与上下文快照 | `request` / `context-snapshot` | 语义对得上 |
| `todo/write` | 整个列表快照 | 无 | 我们不需要 |

补充事实（`dsh-session` 类型注释原文要点）：

- `SESSION_FORMAT_VERSION = 0`，注释明确 "no compatibility is implied, incompatible logs are rejected, and no migration is provided" —— 现阶段没有存储兼容承诺。
- 会话元数据里有 `seedLength`、`parentSession`、`delegationDepth`、`origin: 'subagent'`，即 DSH 自己就带子 agent 委派语义。

## 三、工具侧映射（`dsh-tools`）

- 注册 API：`ctx.tools.register(definition)`，`ToolDefinition` 强制声明 canonical `output`；`ctx.tools.schemas(scope)` 导出 `ToolSchema[]`。我们的 `ToolDefinition`（`src/shared/tool-protocol.ts:39`）只有 `name` / `description` / `inputSchema`，没有 `output` 声明 —— 接入时每个工具都要补一份 output schema。
- 执行流水线：`tools/pre-execute`（allow/deny 门）→ `guard` → `tools/execute`（timeout/retry/metrics 包装）→ `tools/post-execute` → `finalizeContent` → `tools/result`。我们只有「registry 校验入参 + 执行 + 归一化失败」三步，没有可插拔的 4 个 waterfall。
- 取消：每次调用都带调用方 `AbortSignal`，取消码 `ABORTED_BEFORE_DISPATCH` / `ABORTED`，另有时限码 `TOOL_TIMEOUT`。与我们 7.1/7.7 的做法（执行前复查取消、结果回来后不 resume）语义一致，但错误码体系不同，映射要做表。
- 并发：`tools.executionMode(exec)` 只在 `isConcurrencySafe(arguments) === true` 时返回 `parallel`。我们目前是串行执行工具调用，接 DSH 会顺带获得并发分类能力。

## 四、`dsh-headless`（部署形态参考）

它的 runner 是「创建 Agent → 提交一条用户消息 → 等 idle → flush session → 把最后一条非空 assistant 文本打到 stdout，`turn/end completed` 退出码 0，否则 1」，不监听端口，只跑一次任务。这正是我们 6.2 手工验证在做的事，但 DSH 版本没有画布、没有浏览器侧，也没有我们的 store 事务语义。

## 五、结论与建议

1. **不接入**：DSH 与 `AgentHarness`（`src/agent/harness/harness.ts`）职责重叠，不是 `AgentRuntime` 的一个实现。要接就是替换 harness + `SessionRecorder` + 压缩器三件套，属于 M3 之后的架构决策，不是 M2 的收尾工作。
2. **映射可行**：事件层面 12 个 DSH 事件里有 10 个能一一对应，`turn/end.reason` 粒度更细、`user/message` 独立成事件是两处需要额外适配的差异。
3. **如果要接，先决条件**：
   - 等 `@deepseek-ai/*` 出正式版（现在全是 `0.0.x-rc`，且 session 格式 version 0 明确不承诺兼容）；
   - 给我们的画布工具补 `output` 声明，并把错误码映射表写进适配层；
   - 确认 `ctx.tools` 的 scope 语义能容纳「按画布隔离工具可见性」——我们现在是靠 `canvasId` 在执行期校验，不靠注册表分层。
4. **可借鉴的东西已经用在 M2 里**：3.13 的 DSH 风格压缩阈值（thresholdRatio=0.8 / retainRatio=0.16 / token tail / 64k headroom）就是从这套设计里对齐来的。

依赖没有任何变化：`package.json` 未新增 `@deepseek-ai/*`。
