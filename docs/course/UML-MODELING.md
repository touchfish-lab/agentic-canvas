# Agentic Canvas · UML 2.x 系统建模文档

> 本文档对应《软件工程》期末大作业纲要技术底线 ②（**UML 2.x 用例图、类图、顺序图缺一不可**）与实验报告第 5 章、第 7 章及第 16.5 节。文档中所有类名、接口名、可见性修饰符、多重度与方法签名均与本仓库最新 `src/` 源码严格一致。

---

## 1. UML 2.x 用例图（Use Case Diagram）

系统定义三类外部参与者（Actor / External System）：
- **`<<actor>>` 本地创作者（Local Creator）**：在工作台直接编辑画布、通过自然语言指令与 `@`/`/` 上下文驱动智能体协作、管理多画布会话与导出、查看 SQLite 存储与缓存状态及热配置模型供应商；
- **`<<actor>>` 远端协作者（Remote Peer）**：通过房间链接加入实时协同会话，双向同步增量事务并查看三方归因色标；
- **`<<external system>>` 模型与搜索服务（LLM / Ollama / Web Search）**：提供流式工具推理、本地开源模型生成与联网检索能力。

```mermaid
flowchart LR
    Creator["<<actor>> 本地创作者 (Local Creator)"]
    Peer["<<actor>> 远端协作者 (Remote Peer)"]

    subgraph System["Agentic Canvas 智能协作画布系统"]
        UC1(["UC1 画布手工建模与几何编辑"])
        UC2(["UC2 多画布会话管理与多格式导出"])
        UC3(["UC3 自然语言驱动智能体协同"])
        UC4(["UC4 批量删除红框拦截与按轮次撤回"])
        UC5(["UC5 离线规则体检与一键自愈"])
        UC6(["UC6 房间实时协同与 LWW 收敛"])
        UC7(["UC7 SQLite 会话、事务与事件持久化"])
        UC8(["UC8 模型与搜索热配置及存储监控"])
        UC9(["UC9 大模型流式响应缓存加速"])
    end

    LLM["<<external system>> 模型与搜索服务 (DeepSeek / Claude / Ollama)"]

    Creator --> UC1
    Creator --> UC2
    Creator --> UC3
    Creator --> UC5
    Creator --> UC6
    Creator --> UC8

    Peer --> UC6

    UC1 -. "<<include>>" .-> UC7
    UC2 -. "<<include>>" .-> UC7
    UC3 -. "<<include>>" .-> UC7
    UC3 -. "<<include>>" .-> UC9
    UC4 -. "<<extend>> [删除>=3 或撤回轮次]" .-> UC3
    UC5 -. "<<extend>> [检出结构病灶]" .-> UC3
    UC3 --> LLM
    UC8 --> LLM
```

### 用例规约摘要表

| 用例编号 | 用例名称 | 主要参与者 | 核心前置条件 | 核心后置不变量 |
| --- | --- | --- | --- | --- |
| UC1 | 画布手工建模与几何编辑 | 本地创作者 | 工作台已初始化 `CanvasStoreImpl` | 经 `applyTransaction` 原子校验 `checkStructureInvariants`，同步持久化至本地与 SQLite |
| UC2 | 多画布会话管理与多格式导出 | 本地创作者 | 存在至少一个活跃 `CanvasSession` | 支持新建/搜索切换/重命名/复制/级联删除及 SVG/PNG/JSON/`.repro.json` 导出 |
| UC3 | 自然语言驱动智能体协同 | 本地创作者、模型服务 | 已选择 `MockAgentRuntime` 或在线/Ollama 模型 | `AgentHarness` 完成感知-决策-执行多步闭环，渲染流式虚影与原地改动回执 `ChangeReceipt` |
| UC4 | 批量删除拦截与按轮次撤回 | 本地创作者 | `delete_elements` 级联影响 `>= 3` 元素或存在 AI 轮次 | 批量删除经 `dryRun` 原地红框确认（拒绝零写入）；按 `episode` 逆向撤回保留人工未重叠修改 |
| UC5 | 离线规则体检与一键自愈 | 本地创作者 | 停手空闲满 `2.5s` 或主动调用 `inspect_canvas` | `CanvasRuleEngine` 执行 5 类策略（6 条判定分支），`HealthCapsule` 支持一键交给 AI 修复 |
| UC6 | 房间实时协同与 LWW 收敛 | 本地创作者、远端协作者 | 开启协同模式并进入相同 `roomId` | `/ws/collab` 广播增量事务，`ElementLwwTracker` 按 `(HLC, actorId)` 强最终一致收敛 |
| UC7 | SQLite 会话、事务与事件持久化 | 系统内部 | `SqliteDatabaseManager` 完成 Schema v3 迁移 | `canvas_sessions`、`canvas_transactions`、`agent_session_events` 满足外键级联与事务原子性 |
| UC8 | 模型热配置与存储监控 | 本地创作者 | 本机回环或受控容器访问独立设置弹窗 | 供应商密钥以 `0600` 原子落盘；「设置 → 存储」实时展示 SQLite 诊断与缓存开关 |
| UC9 | 大模型流式响应缓存加速 | 系统内部 | LLM 缓存处于开启状态 | `LlmCacheCoordinator` 校验 JSON/SSE 完整性后写入 `llm_cache`，重复请求分帧回放并返回 `HIT` |

---

## 2. UML 2.x 核心类图（Class Diagrams）

事务与事件仓储采用作用域联合主键 `HistoryKey = readonly [sessionId: string, id: string]`，保证复制画布保留历史事件 ID 时跨会话零冲突且支持外键 `ON DELETE CASCADE` 级联清理。

### 2.1 服务端 SQLite 持久化、诊断门面与代理缓存类图（`src/server/`）

```mermaid
classDiagram
    class Repository~TEntity, TKey~ {
        <<interface>>
        +count(): number
        +findById(id: TKey): TEntity | null
        +deleteById(id: TKey): boolean
    }

    class SqliteDatabaseManager {
        -dbPath: string
        -now: Function
        -db: DatabaseSync | null
        -transactionDepth: number
        +getConnection(): DatabaseSync
        +getDbPath(): string
        +getSchemaVersion(): number
        +getEngineDiagnostics(): SqliteEngineDiagnostics
        +isClosed(): boolean
        +runInTransaction~T~(work: Function): T
        +close(): void
    }

    class BaseRepository~TEntity, TKey~ {
        <<abstract>>
        #dbManager: SqliteDatabaseManager
        #tableName: string
        #runInTransaction~TResult~(work: Function): TResult
        +count(): number
        +findById(id: TKey)*: TEntity | null
        +deleteById(id: TKey)*: boolean
    }

    class CanvasSessionRepository {
        +findAll(): CanvasSessionRecord[]
        +findById(id: string): CanvasSessionRecord | null
        +findActiveId(): string | null
        +upsert(input: UpsertCanvasSessionInput): CanvasSessionRecord
        +setActive(id: string): boolean
        +replaceAll(sessions: UpsertCanvasSessionInput[], activeId: string): void
        +clearAll(): number
        +listSessionDiagnostics(limit?: number): CanvasSessionDiagnosticSummary[]
        +deleteById(id: string): boolean
    }

    class TransactionRepository {
        +findById(key: HistoryKey): CanvasTransactionRecord | null
        +findBySessionId(sessionId: string, limit?: number): AttributedTransaction[]
        +findByEpisode(sessionId: string, episode: string): AttributedTransaction[]
        +replaceSessionTransactions(sessionId: string, txs: AttributedTransaction[], max?: number): void
        +append(sessionId: string, tx: AttributedTransaction, max?: number): void
        +deleteById(key: HistoryKey): boolean
    }

    class AgentEventRepository {
        +findById(key: HistoryKey): AgentEventRecord | null
        +findBySessionId(sessionId: string, limit?: number): StoredAgentEventInput[]
        +replaceSessionEvents(sessionId: string, events: StoredAgentEventInput[], max?: number): void
        +deleteById(key: HistoryKey): boolean
    }

    class LlmCacheRepository {
        +findById(cacheKey: string): LlmCacheEntry | null
        +getValidEntry(cacheKey: string, nowMs?: number): LlmCacheEntry | null
        +setEntry(input: PutLlmCacheInput): LlmCacheEntry
        +purgeExpired(nowMs?: number): number
        +clearAll(): number
        +getStats(): LlmCacheStats
        +getDetailedStats(nowMs?: number, maxEntries?: number): LlmCacheDetailedStats
    }

    class RuntimeSettingsRepository {
        +getJson~TValue~(key: string): TValue | undefined
        +setJson~TValue~(key: string, value: TValue, updatedAt?: number): void
    }

    class PersistencePayloadValidator {
        +validateCanvasDocument(value: unknown)$: void
        +parseSessionPayload(raw: unknown, expectedId?: string)$: PersistedCanvasSession
        +parseAgentEventsPayload(rawEvents: unknown)$: StoredAgentEventInput[]
    }

    class PersistenceService {
        -dbManager: SqliteDatabaseManager
        -sessionsRepo: CanvasSessionRepository
        -transactionsRepo: TransactionRepository
        -agentEventsRepo: AgentEventRepository
        -llmCacheRepo: LlmCacheRepository
        -runtimeSettingsRepo: RuntimeSettingsRepository
        +isLlmCacheEnabled(): boolean
        +setLlmCacheEnabled(enabled: boolean): DatabaseCacheSummary
        +recordLlmCacheRequest(hit: boolean): void
        +getHealth(): DatabaseHealthSummary
        +loadSessionsState(): PersistedSessionsState
        +saveSessionsState(rawPayload: unknown): PersistedSessionsState
        +upsertSession(sessionId: string, rawPayload: unknown, markActive?: boolean): PersistedCanvasSession
        +deleteSession(sessionId: string): boolean
        +clearAllSessions(): number
        +purgeExpiredCache(nowMs?: number): number
        +clearCache(): number
        +close(): void
    }

    class PersistenceApiController {
        -service: PersistenceService
        -autoHydrate: boolean
        +handle(request: Request): Promise~Response~
    }

    class LlmCacheCoordinator {
        -repository: LlmCacheRepository
        -ttlMs: number
        -maxBodyBytes: number
        +computeCacheKey(protocol: string, target: string, bodyText: string): Object
        +tryReplay(cacheKey: string, lookupStartedAt?: number): Response | null
        +wrapCachingStream(body: ReadableStream, meta: LlmCacheWriteMeta): ReadableStream
    }

    class ProviderProxyController {
        -options: ProviderProxyOptions
        -cacheCoordinator: LlmCacheCoordinator | null
        +handle(request: Request): Promise~Response~
    }

    class Error
    class PersistenceValidationError {
        +name: string
    }

    Repository <|.. BaseRepository
    BaseRepository <|-- CanvasSessionRepository
    BaseRepository <|-- TransactionRepository
    BaseRepository <|-- AgentEventRepository
    BaseRepository <|-- LlmCacheRepository
    BaseRepository <|-- RuntimeSettingsRepository
    BaseRepository "1..*" o-- "1" SqliteDatabaseManager : aggregates
    PersistenceService "1" *-- "1" SqliteDatabaseManager : owns
    PersistenceService "1" *-- "1" CanvasSessionRepository : composes
    PersistenceService "1" *-- "1" TransactionRepository : composes
    PersistenceService "1" *-- "1" AgentEventRepository : composes
    PersistenceService "1" *-- "1" LlmCacheRepository : composes
    PersistenceService "1" *-- "1" RuntimeSettingsRepository : composes
    PersistenceService ..> PersistencePayloadValidator : validates via
    PersistencePayloadValidator ..> PersistenceValidationError : throws
    Error <|-- PersistenceValidationError
    PersistenceApiController "1" o-- "1" PersistenceService : delegates
    ProviderProxyController "1" *-- "0..1" LlmCacheCoordinator : composes
    LlmCacheCoordinator "1" o-- "1" LlmCacheRepository : reads & writes
```

### 2.2 画布存储引擎、本地存储多态与协同收敛类图（`src/shared/`、`src/canvas/`、`src/app/`）

```mermaid
classDiagram
    class CanvasStore {
        <<interface>>
        +getSnapshot(): CanvasStoreSnapshot
        +getDocument(): CanvasDocument
        +applyTransaction(tx: AttributedTransaction): TransactionApplyResult
        +apply(tx: AttributedTransaction): Object
        +subscribe(listener: CanvasStoreListener): Function
        +setHighlight(ids: string[]): void
        +setFocus(id: string | null): void
        +setSelection(ids: string[]): void
        +clearTransientStates(): void
        +reset(doc?: CanvasDocument, options?: CanvasResetOptions): void
    }

    class CanvasStoreImpl {
        -zustandStore: StoreApi~InternalStoreState~
        -listeners: Set~CanvasStoreListener~
        +getSnapshot(): CanvasStoreSnapshot
        +getDocument(): CanvasDocument
        +applyTransaction(tx: AttributedTransaction): TransactionApplyResult
        +apply(tx: AttributedTransaction): Object
        +replaceTransactions(transactions: AttributedTransaction[]): void
        +reset(doc?: CanvasDocument, options?: CanvasResetOptions): void
    }

    class NamespaceStorageService {
        <<interface>>
        +getRawItem(namespace: string, key: string): string | null
        +setRawItem(namespace: string, key: string, raw: string): void
        +getItem~T~(namespace: string, key: string): T | null
        +setItem~T~(namespace: string, key: string, value: T): void
        +removeItem(namespace: string, key: string): void
        +clearNamespace(namespace: string): void
    }

    class LocalStorageNamespaceAdapter {
        -storage: StorageLike
        +getRawItem(namespace: string, key: string): string | null
        +setRawItem(namespace: string, key: string, raw: string): void
        +clearNamespace(namespace: string): void
    }

    class MemoryStorageAdapter {
        -store: Map~string, string~
        +getRawItem(namespace: string, key: string): string | null
        +setRawItem(namespace: string, key: string, raw: string): void
        +clearNamespace(namespace: string): void
    }

    class SaveStatusTracker {
        -status: SaveStatus
        +arm(): void
        +run(channel: SaveChannel, payload: unknown, write: Function): StorageWriteResult
        +report(channel: SaveChannel, result: StorageWriteResult, payload: unknown): SaveStatusTransition
        +getSnapshot(): SaveStatus
    }

    class ElementLwwTracker {
        +recordTransaction(tx: AttributedTransaction): void
        +hydrateFromTransactions(transactions: AttributedTransaction[]): void
        +applyRemoteTransaction(store: CanvasStore, tx: AttributedTransaction, clock: LocalHlcClock): LwwApplyOutcome
    }

    class LocalHlcClock {
        +next(nowMs?: number): HlcTimestamp
        +receive(remote: HlcTimestamp, nowMs?: number): HlcTimestamp
        +current(): HlcTimestamp
    }

    class CanvasCollabClient {
        -store: CanvasStore
        -lww: ElementLwwTracker
        -clock: LocalHlcClock
        +getStatus(): CollabStatus
        +subscribe(listener: CollabStatusListener): Function
        +setMode(nextMode: CollabMode): void
        +setRoom(nextRoomId: string): void
        +reconnect(): void
        +dispose(): void
    }

    CanvasStore <|.. CanvasStoreImpl
    NamespaceStorageService <|.. LocalStorageNamespaceAdapter
    NamespaceStorageService <|.. MemoryStorageAdapter
    CanvasCollabClient "1" o-- "1" CanvasStore : observes & updates
    CanvasCollabClient "1" *-- "1" ElementLwwTracker : composes
    CanvasCollabClient "1" o-- "1" LocalHlcClock : ticks
```

### 2.3 智能体多态运行时、洋葱中间件与五类规则策略类图（`src/agent/`、`src/tools/`）

```mermaid
classDiagram
    class AgentRuntime {
        <<interface>>
        +converse(input: ConversationInput): AsyncIterable~AgentEvent~
        +resume(callId: string, result: ToolExecutionResult): void
        +tools(): ToolDefinition[]
        +updateContext(context?: string, hash?: string): void
    }

    class ProviderRuntime {
        -adapter: ProviderAdapter
        +converse(input: ConversationInput): AsyncIterable~AgentEvent~
        +resume(callId: string, result: ToolExecutionResult): void
        +injectSteer(text: string): void
    }

    class MockAgentRuntime {
        -deps: RuntimeDeps
        +load(script: MockScript): void
        +converse(input: ConversationInput): AsyncIterable~AgentEvent~
        +resume(callId: string, result: ToolExecutionResult): void
    }

    class ProviderAdapter {
        <<interface>>
        +id: AgentRuntimeProviderId
        +stream(request: ProviderStreamRequest): AsyncIterable~ProviderStreamEvent~
    }
    class OpenAICompatibleAdapter
    class AnthropicAdapter

    class ToolRegistry {
        <<interface>>
        +register(def: ToolDefinition, handler: ToolHandler): void
        +unregister(name: string): boolean
        +has(name: string): boolean
        +list(): ToolDefinition[]
        +execute(call: ToolCall, ctx: ToolExecutionContext): Promise~ToolExecutionResult~
        +dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise~DryRunResult~
    }

    class DefaultToolRegistry {
        -entries: Map~string, RegistryEntry~
        +register(def: ToolDefinition, handler: RegisterableToolHandler): void
        +execute(call: ToolCall, ctx: ToolExecutionContext): Promise~ToolExecutionResult~
        +dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise~DryRunResult~
    }

    class HarnessPlugin {
        <<interface>>
        +name: string
        +beforeToolCall(ctx: BeforeToolCallContext): Promise~BeforeToolCallDecision | void~
        +afterToolCall(ctx: AfterToolCallContext): Promise~ToolExecutionResult | void~
        +onEvent(event: HarnessEvent): void
    }

    class AgentHarness {
        -runtime: AgentRuntime
        -plugins: HarnessPlugin[]
        -maxSteps: number
        -maxConsecutiveToolErrors: number
        +state(): HarnessState
        +steer(raw: string): boolean
        +stop(): void
        +canRetry(): boolean
        +retry(): AsyncIterable~HarnessEvent~ | null
        +send(raw: string, options?: Object): AsyncIterable~HarnessEvent~
    }

    class SessionRecorder {
        -session: AgentSession
        +onEvent(event: HarnessEvent): void
    }

    class AgentSession {
        -items: AgentSessionEvent[]
        -canvasId: string
        +append(input: AgentSessionEventInput): AgentSessionEvent
        +events(): AgentSessionEvent[]
        +hydrateRemoteEvents(remoteEvents: AgentSessionEvent[]): boolean
        +flush(): void
        +clear(): void
    }

    class CanvasInspectionRule {
        <<interface>>
        +category: CanvasRuleCategory
        +detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined
    }
    class IsolatedNodeRule
    class OverlappingElementsRule
    class HierarchyDisorderRule
    class DuplicateContentRule
    class UnnamedShapeRule

    class CanvasRuleEngine {
        -rules: CanvasInspectionRule[]
        +getRules(): CanvasInspectionRule[]
        +inspect(doc: CanvasDocument, options?: InspectCanvasOptions): CanvasInspectionReport
    }

    AgentRuntime <|.. ProviderRuntime
    AgentRuntime <|.. MockAgentRuntime
    ProviderRuntime "1" *-- "1" ProviderAdapter : delegates SSE
    ProviderAdapter <|.. OpenAICompatibleAdapter
    ProviderAdapter <|.. AnthropicAdapter
    ToolRegistry <|.. DefaultToolRegistry
    HarnessPlugin <|.. SessionRecorder
    AgentHarness "1" o-- "1" AgentRuntime : orchestrates
    AgentHarness "1" o-- "0..*" HarnessPlugin : notifies
    SessionRecorder "1" o-- "1" AgentSession : records into
    CanvasInspectionRule <|.. IsolatedNodeRule
    CanvasInspectionRule <|.. OverlappingElementsRule
    CanvasInspectionRule <|.. HierarchyDisorderRule
    CanvasInspectionRule <|.. DuplicateContentRule
    CanvasInspectionRule <|.. UnnamedShapeRule
    CanvasRuleEngine "1" o-- "1..*" CanvasInspectionRule : evaluates
```

---

## 3. UML 2.x 顺序图（Sequence Diagrams）

### 3.1 智能体感知-决策-执行闭环与 SQLite 流式响应缓存序列图（对应报告 16.5）

```mermaid
sequenceDiagram
    autonumber
    actor User as 本地创作者
    participant UI as App / useAgentHarness
    participant Harness as AgentHarness
    participant Runtime as ProviderRuntime
    participant Proxy as ProviderProxyController
    participant Cache as LlmCacheCoordinator
    participant LLM as 上游大模型
    participant Registry as DefaultToolRegistry
    participant Store as CanvasStoreImpl
    participant Session as SessionRecorder / AgentSession
    participant DB as PersistenceApiController

    User->>+UI: 输入自然语言指令 + @提及元素
    UI->>+Harness: send(raw, { images })
    Harness->>Store: getSnapshot() 构造预算裁剪 <canvas_context>
    Harness->>Session: onEvent(turn-started)

    loop 多步工具推理循环 (step <= maxSteps, 连续同类错 < 3)
        Harness->>+Runtime: converse(input) / resume(callId, result)
        Runtime->>+Proxy: POST /api/openai/chat/completions (stream: true)
        Proxy->>+Cache: tryReplay(cacheKey)
        alt 命中 SQLite 缓存 (llm_cache 有效条目)
            Cache-->>-Proxy: 分帧 SSE Response (X-Agentic-Cache: HIT)
            Proxy-->>Runtime: 流式回放 tool_calls / delta
        else 未命中缓存
            Cache-->>Proxy: null
            Proxy->>+LLM: 转发请求 (注入服务端 API Key)
            LLM-->>-Proxy: 流式 SSE 参数增量与完成帧
            Proxy->>Cache: isCacheablePayload() 通过后 setEntry()
            Proxy-->>-Runtime: 流式响应 (X-Agentic-Cache: MISS)
        end
        Runtime-->>-Harness: tool-call-args-delta (触发画布流式生长虚影) & tool-call
        Harness->>+UI: executeTool(call, episode)
        UI->>+Registry: execute(call, ToolExecutionContext)
        Registry->>+Store: applyTransaction(AttributedTransaction)
        Store->>Store: checkStructureInvariants() & deepFreeze()
        Store-->>-Registry: { transactionId, affectedIds }
        Registry-->>-UI: ToolExecutionSuccess
        UI-->>-Harness: ToolExecutionResult
        Harness->>Session: onEvent(tool-finished)
    end

    Harness-->>-UI: turn-finished (弹出原地改动回执 ChangeReceipt)
    Session->>+DB: PUT /api/db/agent-sessions/:canvasId
    DB-->>-Session: HTTP 200 (WAL 事务落盘)
    UI->>+DB: PUT /api/db/sessions (merge: true)
    DB-->>-UI: HTTP 200
    UI-->>-User: 渲染最终画布元素与回执操作条
```

### 3.2 批量删除原地红框拦截（`dryRun`）与按轮次（`episode`）逆向撤回

```mermaid
sequenceDiagram
    autonumber
    actor User as 本地创作者
    participant Agent as AgentHarness
    participant Hook as useAgentHarness
    participant Registry as DefaultToolRegistry
    participant Store as CanvasStoreImpl
    participant Undo as useCanvasUndo

    Agent->>+Hook: executeTool(delete_elements, episode)
    Hook->>+Registry: dryRun(delete_elements, ctx)
    Registry->>Store: getDocument() 计算含 Scene 子元素与级联连线的真实删除集
    Registry-->>-Hook: DryRunResult(kind='plan', deletes.length >= 3)
    Hook-->>User: 渲染并集红框与原地确认条 (PendingToolApproval)

    alt 用户拒绝删除
        User->>Hook: reject()
        Note over Store: 零写入，画布状态保持原状
        Hook-->>Agent: ToolExecutionFailure(code='execution_failed', '用户已取消批量删除')
    else 用户确认删除
        User->>Hook: approve()
        Hook->>+Registry: execute(delete_elements, ctx)
        Registry->>+Store: applyTransaction(deleteTx)
        Store-->>-Registry: { transactionId, affectedIds }
        Registry-->>-Hook: ToolExecutionSuccess
        Hook-->>-Agent: ToolExecutionSuccess
    end

    opt 后续用户按轮次精准撤回 AI 改动
        User->>+Undo: previewEpisodeRevert(episode)
        Undo-->>User: 返回受影响元素数（保留人工后续未重叠字段修改）
        User->>Undo: revertEpisode(episode)
        Undo->>+Store: applyTransaction(inverseTx with reverts=episode)
        Store-->>-Undo: TransactionApplyResult
        Undo-->>-User: 画布精确回退并向 AgentSession 记录观察事件
    end
```

### 3.3 多人实时协同（`/ws/collab` + Kulkarni HLC / 元素级 LWW 收敛）

```mermaid
sequenceDiagram
    autonumber
    actor Alice as 本地创作者 (Alice)
    participant StoreA as CanvasStoreImpl (A)
    participant ClientA as CanvasCollabClient (A)
    participant Relay as CollabRelayServer (/ws/collab)
    participant ClientB as CanvasCollabClient (B)
    participant LwwB as ElementLwwTracker (B)
    participant StoreB as CanvasStoreImpl (B)

    ClientA->>+Relay: WebSocket Upgrade + join(roomId, peerA)
    Relay-->>-ClientA: joined + presence(peers=[A])
    ClientB->>+Relay: WebSocket Upgrade + join(roomId, peerB)
    Relay-->>ClientA: presence(peers=[A, B])
    Relay-->>-ClientB: joined + presence(peers=[A, B])

    opt 房间已有在线成员时初连快照同步
        ClientB->>Relay: sync-request
        Relay->>ClientA: sync-request
        ClientA->>Relay: sync-snapshot(document)
        Relay->>ClientB: sync-snapshot(document)
    end

    Alice->>+StoreA: applyTransaction(txA with HLC_A)
    StoreA-->>-ClientA: store.subscribe 触发增量外发
    ClientA->>+Relay: tx(txA)
    Relay->>-ClientB: 广播 tx(txA)
    ClientB->>+LwwB: applyRemoteTransaction(StoreB, txA, clockB)
    alt 远端 (HLC_A, actorId_A) 水位胜出
        LwwB->>+StoreB: applyTransaction(convergedTx)
        StoreB-->>-LwwB: 更新画布并保留协作者归因色标
        LwwB-->>ClientB: { applied: true }
    else 本地已有更高 HLC 水位或删除墓碑
        Note over StoreB: 压制过期写操作，确保多副本强最终一致
        LwwB-->>-ClientB: { applied: false }
    end
```
