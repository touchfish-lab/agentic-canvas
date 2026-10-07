# M0 接口草案 · store API 与 Agent Runtime(供 A/B 评审后各自主笔)

> **状态更新(2026-10-06)**:本草案已完成历史使命,大部分形状已被正式实现取代——
> 数据模型与 store 见 `src/shared/element.ts`、`src/shared/store.ts`、`src/shared/transaction.ts`、`src/canvas/store.ts`(PR #4);
> Runtime 接口见 `src/shared/agent-runtime.ts`(PR #10,接口落 shared 修正了本草案 §二 的位置建议);
> 工具协议权威类型见 `src/shared/tool-protocol.ts`(PR #10 上移)。
> 与草案的已知分歧:A 实现为平铺 `fromId/toId`(优于草案嵌套式,评审已确认)、
> `BaseElement/shapeKind/Record` 命名(以实现为准)。以下原文仅作决策过程存档,不再作为实现依据。

> 起草:成员 C(技术负责人)。按 TEAM_PLAN M0 流程,接口文件由主笔人落地;
> 本草案的作用是给出与已合入协议(见下)对齐的起点形状,把三条线的开发并行化。
> A/B 评审时直接在本文件上改(异步评论),定稿后以各自 PR 落入代码,接口冻结生效。

**已定形协议(PR #2,`src/tools/`)**:`ToolDefinition`、`ToolCall`、`ToolExecutionResult`、
`DryRunResult`、`AttributedTransaction`、`ToolStorePort`、`TempIdMapper`。
以下草案全部 import 这些类型,不重复定义。

---

## 一 · 画布数据模型与 store API 草案(供成员 A 主笔,任务 2.1~2.4)

### 1. 数据模型(`src/shared/`,任务 2.1/2.4)

```ts
/** schemaVersion:数据格式版本,迁移依据(spec) */
export const CANVAS_SCHEMA_VERSION = 1

export interface CanvasDocument {
  schemaVersion: number
  elements: ReadonlyMap<string, CanvasElement>  // 或 Record<string, CanvasElement>,序列化时定
}

export type CanvasElement = TextElement | ShapeElement | ConnectorElement

interface ElementBase {
  readonly id: string
  readonly type: 'text' | 'shape' | 'connector'
  readonly position: { x: number; y: number }   // connector 无独立 position,见下
  readonly size: { width: number; height: number }
  readonly style: ElementStyle                   // 颜色/字号等,字段自定
  readonly updatedAt: { physical: number; counter: number }  // LWW 排序键(D15),HlcTimestamp
}

export interface TextElement extends ElementBase {
  readonly type: 'text'
  readonly text: string                          // 必填(spec)
}

export interface ShapeElement extends ElementBase {
  readonly type: 'shape'
  readonly shape: 'rect' | 'ellipse' | 'diamond'  // M1 起步集合,可扩
  readonly text: string                          // 必填(spec)
}

/** connector:以元素 ID 引用两端(D8),端点重算用议题 3 的方案 b */
export interface ConnectorElement extends Omit<ElementBase, 'position' | 'size'> {
  readonly type: 'connector'
  readonly from: ConnectorEndpoint
  readonly to: ConnectorEndpoint
  readonly text?: string                         // 连线标签,可选(spec)
}

interface ConnectorEndpoint {
  elementId: string
  side?: 'auto' | 'top' | 'bottom' | 'left' | 'right'  // 默认 'auto'
}
```

**待 A 定案的点**:elements 用 Map 还是 Record(序列化格式);级联删除规则放数据模型层还是 store 层(建议 store 的不变量检查,任务 5.3);`updatedAt` 是否直接复用写入事务的 HLC(建议是,免得两处时钟)。

### 2. 归因事务(`src/shared/`,任务 2.2)

**建议:直接采纳 PR #2 的 `src/tools/transaction.ts` 全部形状,上移 `src/shared/transaction.ts`,原位置 re-export 或删除。**
该文件已按 D14 定案落形:`HlcTimestamp`、`CanvasOperation`(create/update/delete 三态,载荷宽形状待 2.1 定案后收窄)、`AttributedTransaction`。HLC 生成器(节点内的物理时钟 + 计数器)由 A 一并实现,排序按 `(HLC, actorId)` 字典序(D14)。

### 3. store API(`src/canvas/store.ts`,任务 2.3 / 5.x)

```ts
import type { AttributedTransaction, HlcTimestamp } from '@shared/transaction'
import type { CanvasDocument, CanvasElement } from '@shared/model'

export interface CanvasStore {
  /** 唯一写入路径(D1/D9)。结构不变量检查在此执行,任一操作失败整体拒绝 */
  apply(tx: AttributedTransaction): ApplyResult
  /** 快照读取(深拷贝或不可变化身,防外部直接改) */
  snapshot(): CanvasDocument
  /** 事件订阅(含远程事务应用,D14 同一格式) */
  subscribe(listener: (event: StoreEvent) => void): () => void

  /* ---- 瞬态状态(D13,不入事务流、不持久化) ---- */
  highlight(ids: readonly string[]): void
  focus(id: string): void
  /* ---- HLC 服务(写事务方取时间戳用,D14) ---- */
  now(): HlcTimestamp
}

export type ApplyResult =
  | { ok: true; transactionId: string }
  | { ok: false; reason: InvariantViolation }

export interface InvariantViolation {
  /** 悬挂引用 / connector 两端缺失 / 重复 ID / 空文本... */
  code: string
  message: string
  path?: string
}

export type StoreEvent =
  | { kind: 'transaction-applied'; tx: AttributedTransaction; affectedIds: string[] }
  | { kind: 'transaction-rejected'; tx: AttributedTransaction; violation: InvariantViolation }
  | { kind: 'highlight'; ids: string[] }
  | { kind: 'focus'; id: string }
```

**与 C 线的对齐点**:`apply` 即 PR #2 `ToolStorePort.apply` 的完全体;工具执行结果里的
`transaction` 就是传入 `apply` 的那条 `AttributedTransaction`(回执 `transactionId` 即 `tx.id`,
或 store 重新分配 ID——A 定,定了 C 改 `ToolStorePort` 跟随,一处改动)。

**撤销钩子(D16,C 的 undo.ts 消费)**:建议 store 暴露 `history(episode?: string): readonly AttributedTransaction[]`(读事务流,C 做逆向 patch 后再 `apply` 撤销事务)。形状 A 定。

---

## 二 · Agent Runtime 接口草案(供成员 B 主笔,任务 4.1~4.3)

### 1. 统一 Runtime 接口(`src/agent/runtime/types.ts`,任务 4.1)

```ts
import type {
  ToolCall, ToolDefinition, ToolExecutionResult,
} from '@tools/protocol'

/** 一条用户消息 = 一个新 episode(D14),episode ID 在此生成 */
export interface AgentRuntime {
  /**
   * 发起对话,接收事件流。
   * 工具调用回合:runtime 发出 tool-call 事件 → 调用方执行 registry.execute →
   * 把结果经 resume 回传 → runtime 继续(非流式回合,D4)。
   */
  converse(input: ConversationInput): AsyncIterable<AgentEvent>
  /** 工具执行结果回传(与 tool-call 事件的 callId 配对) */
  resume(callId: string, result: ToolExecutionResult): void
  /** 当前全部可调用工具的 provider 无关描述(D11:翻译在此层内完成) */
  tools(): readonly ToolDefinition[]
}

export interface ConversationInput {
  /** 用户消息文本 */
  message: string
  /** episode ID(runtime 内部生成或调用方注入,定了就不改——影响 C 的执行上下文) */
  episode: string
  /** 画布上下文(B2 构建:CanvasSummary / SelectedElements / NearbyElements / HistorySummary) */
  context: CanvasContextPayload
}

export type AgentEvent =
  | { kind: 'text-delta'; text: string }                    // 纯文本回复,流式(D4)
  | { kind: 'text-done' }
  | { kind: 'tool-call'; call: ToolCall }                   // 模型发起工具调用(非流式)
  | { kind: 'turn-done' }                                   // 一轮结束(可能有多个 tool-call 循环)
  | { kind: 'error'; error: AgentError }

export interface AgentError {
  code: 'provider_error' | 'network_error' | 'protocol_error' | 'aborted'
  message: string
  retryable: boolean
}
```

### 2. 注册与组装(`src/agent/runtime/`,任务 4.2)

```ts
export interface AgentRuntimeProvider {
  /** 'mock' | 'openai-compatible' | 'anthropic' */
  readonly id: string
  createRuntime(deps: RuntimeDeps): AgentRuntime
}

export interface RuntimeDeps {
  /** 供应商配置(真实模式来自 server 代理端点;mock 模式本地) */
  config: RuntimeConfig
  /** 注入工具清单与执行器:runtime 翻译格式并驱动调用循环 */
  registry: ToolRegistryFacade
}

/** C 线暴露给 B 的最小门面(比 ToolRegistry 窄:不暴露 register/unregister) */
export interface ToolRegistryFacade {
  list(): readonly ToolDefinition[]
  execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult>
  dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise<DryRunResult>
}
```

### 3. Mock Agent 脚本化驱动(任务 4.3)

```ts
/** 脚本化场景:测试与无网兜底的核心(spec:Mock 不替代真实链路,但接口一致) */
export interface ScriptedRuntime extends AgentRuntime {
  /** 装载脚本:按序回放,tool-call 后等待 resume 再继续 */
  load(script: MockScript): void
}

export type MockScript = readonly MockStep[]

export type MockStep =
  | { kind: 'say'; text: string }                        // 一次性发出 text-delta(或分片)
  | { kind: 'call'; call: ToolCall }                     // 发出 tool-call,等 resume
  | { kind: 'fail'; error: AgentError }
```

**测试约定(B 的 M1 验收依据)**:同一套 `MockScript` 在 Mock 与真实 provider 上行为一致
(TEAM_PLAN 测试计划:验证「可替换」成立)。

---

## 三 · 三份接口文件的最终归属

| 文件 | 主笔 | 位置 | 状态 |
|------|------|------|------|
| 工具协议 schema | C | `src/tools/`(protocol/registry/temp-id/transaction) | ✅ PR #2 已交 |
| 数据模型与 store API | A | `src/shared/`(model/transaction)+ `src/canvas/store.ts` | 草案见上,待 A PR |
| Runtime 接口 | B | `src/agent/runtime/types.ts` | 草案见上,待 B PR |

合入 main 即接口冻结;之后 `src/shared/` 改动走三人同意 + 小 PR(TEAM_PLAN 第五节)。
