# Agentic Canvas · UML 2.x 系统建模文档

> 本文档对应《软件工程》课程设计纲要技术底线 ②（UML 2.x 用例图、类图、顺序图缺一不可）与实验报告第 5 章、第 16.5 节，图中省略部分参数、分支和适配层，完整接口见[源代码地图](../README.md)。

---

## 1. UML 2.x 用例图（Use Case Diagram）

系统涉及三类外部参与者（Actor）：
- **本地创作者（Local Creator）**：在工作台直接编辑画布、通过自然语言指令驱动智能体协作、管理多画布会话、导出文档及配置供应商；
- **远端协作者（Remote Peer）**：通过共享房间链接加入实时协同房间，同步编辑与查看三方归因；
- **模型与工具服务（LLM / Ollama / Web Search）**：提供推理、结构化工具调用与本地/远端生成能力。

```mermaid
flowchart LR
    Creator["本地创作者 (Local Creator)"]
    Peer["远端协作者 (Remote Peer)"]
    LLM["大模型服务 (OpenAI-compatible / Anthropic / Ollama)"]

    subgraph System["Agentic Canvas 智能协作画布系统"]
        UC1(["UC1 画布手工建模与几何编辑"])
        UC2(["UC2 多画布会话管理与导出"])
        UC3(["UC3 自然语言驱动智能体协同"])
        UC4(["UC4 批量删除红框拦截与按轮次撤回"])
        UC5(["UC5 离线规则体检与一键自愈"])
        UC6(["UC6 房间实时协同与 LWW 收敛"])
        UC7(["UC7 SQLite 持久化与 LLM 响应缓存"])
        UC8(["UC8 模型供应商热配置与连通性测试"])
    end

    Creator --> UC1
    Creator --> UC2
    Creator --> UC3
    Creator --> UC4
    Creator --> UC5
    Creator --> UC6
    Creator --> UC8

    Peer --> UC6

    UC3 -. "<<include>>" .-> UC7
    UC3 --> LLM
    UC5 -. "<<extend>>" .-> UC3
    UC2 -. "<<include>>" .-> UC7
```

### 用例规约摘要表

| 用例编号 | 用例名称 | 主要参与者 | 核心前置条件 | 核心后置状态 |
| --- | --- | --- | --- | --- |
| UC1 | 画布手工建模与几何编辑 | 本地创作者 | 工作台已初始化 `CanvasStoreImpl` | 通过 `applyTransaction` 原子校验并持久化画布文档 |
| UC2 | 多画布会话管理与导出 | 本地创作者 | 存在至少一个活跃 `CanvasSession` | 支持新建/重命名/复制/删除与 PNG/SVG/JSON/`.repro.json` 导出，变更同步至 SQLite |
| UC3 | 自然语言驱动智能体协同 | 本地创作者、LLM | 已选择 Mock 或真实模型供应商 | `AgentHarness` 完成感知-决策-执行闭环，生成归因事务并记录 `AgentSession` |
| UC4 | 批量删除保护与按轮次撤回 | 本地创作者 | 删除 `>= 3` 元素或存在 AI 轮次事务 | 批量删除先过 `dryRun` 原地确认；按 `episode` 逆向撤回不误伤人工编辑 |
| UC5 | 离线规则体检与一键自愈 | 本地创作者 | 画布存在元素 | 检查孤立、重复、层级异常、重叠、未命名图形，可交由 Agent 调整 |
| UC6 | 房间实时协同与 LWW 收敛 | 本地创作者、远端协作者 | 开启协同模式并加入相同 `roomId` | 通过 `/ws/collab` 中继广播增量事务，按 `(HLC, actorId)` 最终一致收敛 |
| UC7 | SQLite 持久化与 LLM 缓存 | 系统内部 | SQLite 数据库已迁移就绪 | 会话、事务、Agent 事件落库 `.data/agentic-canvas.db`，`llm_cache` 命中返回 `HIT` |
| UC8 | 模型供应商热配置与测试 | 本地创作者 | 本机回环地址访问 | 配置以 `0600` 写入 `.data/provider-config.json` 并热生效 |

---

## 2. UML 2.x 核心类图（Class Diagram）

事务和事件仓储使用复合键 `HistoryKey = readonly [sessionId: string, id: string]`，复制画布时保留原始 ID。

类图按「服务端持久化 OOP 分层」「画布引擎与协同层」「智能体调度与工具层」三部分严谨展示继承、实现、组合与依赖关系。

### 2.1 服务端 SQLite 持久化与领域服务类图（`src/server/db/`）

```mermaid
classDiagram
    class SqliteDatabaseManager {
        -dbPath: string
        -db: DatabaseSync | null
        -transactionDepth: number
        +constructor(options?: SqliteDatabaseOptions)
        +getConnection() DatabaseSync
        +getDbPath() string
        +getSchemaVersion() number
        +isClosed() boolean
        +runInTransaction~T~(work: Function) T
        +close() void
    }

    class BaseRepository~TEntity, TKey~ {
        <<abstract>>
        #dbManager: SqliteDatabaseManager
        #tableName: string
        #runInTransaction~TResult~(work: Function) TResult
        +count() number
        +findById(id: TKey)* TEntity | null
        +deleteById(id: TKey)* boolean
    }

    class CanvasSessionRepository {
        +findAll() CanvasSessionRecord[]
        +findById(id: string) CanvasSessionRecord | null
        +findActiveId() string | null
        +upsert(input: UpsertCanvasSessionInput) CanvasSessionRecord
        +setActive(id: string) boolean
        +replaceAll(sessions: UpsertCanvasSessionInput[], activeId: string) void
        +deleteById(id: string) boolean
    }

    class TransactionRepository {
        +findById(key: HistoryKey) CanvasTransactionRecord | null
        +findBySessionId(sessionId: string, limit?: number) AttributedTransaction[]
        +findByEpisode(sessionId: string, episode: string) AttributedTransaction[]
        +replaceSessionTransactions(sessionId: string, txs: AttributedTransaction[], max?: number) void
        +append(sessionId: string, tx: AttributedTransaction, max?: number) void
        +deleteById(key: HistoryKey) boolean
        +deleteBySessionId(sessionId: string) number
    }

    class AgentEventRepository {
        +findById(key: HistoryKey) AgentEventRecord | null
        +findBySessionId(sessionId: string, limit?: number) StoredAgentEventInput[]
        +replaceSessionEvents(sessionId: string, events: StoredAgentEventInput[], max?: number) void
        +deleteById(key: HistoryKey) boolean
        +deleteBySessionId(sessionId: string) number
    }

    class LlmCacheRepository {
        +findById(cacheKey: string) LlmCacheEntry | null
        +getValidEntry(cacheKey: string, nowMs?: number) LlmCacheEntry | null
        +setEntry(input: PutLlmCacheInput) LlmCacheEntry
        +deleteById(cacheKey: string) boolean
        +clearAll() number
        +getStats() LlmCacheStats
    }

    class PersistenceService {
        -dbManager: SqliteDatabaseManager
        -sessionsRepo: CanvasSessionRepository
        -transactionsRepo: TransactionRepository
        -agentEventsRepo: AgentEventRepository
        -llmCacheRepo: LlmCacheRepository
        +getLlmCacheRepository() LlmCacheRepository
        +getHealth() DatabaseHealthSummary
        +loadSessionsState() PersistedSessionsState
        +saveSessionsState(rawPayload: unknown) PersistedSessionsState
        +upsertSession(sessionId: string, rawPayload: unknown, markActive?: boolean) PersistedCanvasSession
        +deleteSession(sessionId: string) boolean
        +loadAgentEvents(canvasId: string) StoredAgentEventInput[]
        +saveAgentEvents(canvasId: string, rawPayload: unknown) StoredAgentEventInput[]
        +clearAgentEvents(canvasId: string) number
        +getCacheStats() LlmCacheStats
        +clearCache() number
        +close() void
    }

    class PersistenceValidationError {
        +name: string
    }

    BaseRepository <|-- CanvasSessionRepository
    BaseRepository <|-- TransactionRepository
    BaseRepository <|-- AgentEventRepository
    BaseRepository <|-- LlmCacheRepository
    BaseRepository --> SqliteDatabaseManager : uses
    PersistenceService *-- SqliteDatabaseManager : owns
    PersistenceService *-- CanvasSessionRepository : composes
    PersistenceService *-- TransactionRepository : composes
    PersistenceService *-- AgentEventRepository : composes
    PersistenceService *-- LlmCacheRepository : composes
    PersistenceService ..> PersistenceValidationError : throws
```

### 2.2 前端画布引擎、协同与智能体核心类图

```mermaid
classDiagram
    class CanvasStore {
        <<interface>>
        +getSnapshot() CanvasStoreSnapshot
        +getDocument() CanvasDocument
        +applyTransaction(tx: AttributedTransaction) TransactionApplyResult
        +subscribe(listener: CanvasStoreListener) Function
        +setHighlight(ids: string[]) void
        +setFocus(id: string | null) void
        +setSelection(ids: string[]) void
        +reset(doc?: CanvasDocument, options?: CanvasResetOptions) void
        +replaceTransactions(transactions: AttributedTransaction[]) void
    }

    class CanvasStoreImpl {
        -document: CanvasDocument
        -transactions: AttributedTransaction[]
        +constructor(initialDocument?: CanvasDocument)
        +getSnapshot() CanvasStoreSnapshot
        +getDocument() CanvasDocument
        +applyTransaction(tx: AttributedTransaction) TransactionApplyResult
        +apply(tx: AttributedTransaction) Object
        +subscribe(listener: CanvasStoreListener) Function
        +reset(doc?: CanvasDocument, options?: CanvasResetOptions) void
    }

    class NamespaceStorageService {
        <<interface>>
        +getRawItem(namespace: string, key: string) string | null
        +setRawItem(namespace: string, key: string, raw: string) void
        +getItem~T~(namespace: string, key: string) T | null
        +setItem~T~(namespace: string, key: string, value: T) void
        +removeItem(namespace: string, key: string) void
    }

    class LocalStorageNamespaceAdapter {
        -storage: StorageLike
        +constructor(storage?: StorageLike)
        +getRawItem(namespace: string, key: string) string | null
        +setRawItem(namespace: string, key: string, raw: string) void
    }

    class SaveStatusTracker {
        -status: SaveStatus
        +arm() void
        +run(channel: SaveChannel, payload: unknown, write: Function) StorageWriteResult
        +report(channel: SaveChannel, result: StorageWriteResult, payload: unknown) SaveStatusTransition
        +getSnapshot() SaveStatus
    }

    class CanvasCollabClient {
        -store: CanvasStore
        +constructor(options: CanvasCollabClientOptions)
        +getStatus() CollabStatus
        +subscribe(listener: CollabStatusListener) Function
        +setMode(nextMode: CollabMode) void
        +setRoom(nextRoomId: string) void
        +reconnect() void
        +dispose() void
    }

    class AgentRuntime {
        <<interface>>
        +runTurn(input: ConversationInput) AsyncIterable~AgentEvent~
    }

    class ToolRegistry {
        <<interface>>
        +list() ToolDefinition[]
        +execute(call: ToolCall, context: ToolExecContext) Promise~ToolExecutionResult~
        +dryRun(call: ToolCall, context: ToolExecContext) Promise~ToolDryRunResult~
    }

    class AgentHarness {
        -deps: AgentHarnessDeps
        +constructor(deps: AgentHarnessDeps)
        +state() HarnessState
        +steer(raw: string) boolean
        +stop() void
        +canRetry() boolean
        +retry() AsyncIterable~HarnessEvent~ | null
        +send(text: string, images?: AgentImage[], options?: SendOptions) AsyncIterable~HarnessEvent~
    }

    class AgentSession {
        -items: AgentSessionEvent[]
        -canvasId: string
        -hooks?: AgentSessionPersistenceHooks
        +append(input: AgentSessionEventInput) AgentSessionEvent
        +events() AgentSessionEvent[]
        +surfaceEvents() AgentSessionEvent[]
        +recoverInterruptedTurns() void
        +setPersistenceHooks(hooks?: AgentSessionPersistenceHooks) void
        +hydrateRemoteEvents(remoteEvents: AgentSessionEvent[]) boolean
        +flush() void
        +clear() void
    }

    class SessionRecorder {
        -session: AgentSession
        +constructor(session: AgentSession)
        +onEvent(event: HarnessEvent) void
    }

    CanvasStore <|.. CanvasStoreImpl
    NamespaceStorageService <|.. LocalStorageNamespaceAdapter
    CanvasCollabClient --> CanvasStore : observes & updates
    AgentHarness --> AgentRuntime : delegates inference
    AgentHarness --> ToolRegistry : executes & dryRuns
    SessionRecorder --> AgentSession : appends events
```

---

## 3. UML 2.x 顺序图（Sequence Diagrams）

### 3.1 智能体感知-决策-执行闭环与 LLM 缓存流程

```mermaid
sequenceDiagram
    autonumber
    actor User as 本地创作者
    participant UI as App / CanvasCommandBar
    participant Harness as AgentHarness
    participant Proxy as Server Proxy (/api/openai/*)
    participant Cache as LlmCacheRepository
    participant LLM as 上游大模型
    participant Registry as ToolRegistry
    participant Store as CanvasStoreImpl
    participant DB as PersistenceService (SQLite)

    User->>UI: 输入自然语言指令 + @提及元素
    UI->>Harness: send(text, images, context)
    Harness->>Harness: 组装受预算裁剪的 ContextSnapshot
    Harness->>Proxy: POST /api/openai/chat/completions
    Proxy->>Cache: getValidEntry(cacheKey)
    alt 命中 SQLite 缓存 (ENABLE_LLM_CACHE=1)
        Cache-->>Proxy: LlmCacheEntry (hit_count + 1)
        Proxy-->>Harness: SSE/JSON 响应 (X-Agentic-Cache: HIT)
    else 未命中缓存
        Cache-->>Proxy: null
        Proxy->>LLM: 转发推理请求 (注入 server API Key)
        LLM-->>Proxy: 流式 tool-call 参数增量与回复
        Proxy->>Cache: setEntry(cacheKey, responseJson)
        Proxy-->>Harness: 流式响应 (X-Agentic-Cache: MISS)
    end
    Harness->>Registry: execute(call, episode)
    Registry->>Store: applyTransaction(AttributedTransaction)
    Store->>Store: checkStructureInvariants()
    Store-->>Registry: transactionId, affectedIds
    Registry-->>Harness: ToolExecutionResult
    Harness-->>UI: 更新画布与原地改动回执 (ChangeReceipt)
    UI->>DB: PUT /api/db/sessions & PUT /api/db/agent-sessions/:id
    DB-->>UI: HTTP 200 (WAL 事务落库)
```

### 3.2 批量删除确认（`dryRun`）与按轮次撤回

```mermaid
sequenceDiagram
    autonumber
    actor User as 本地创作者
    participant Harness as useAgentHarness
    participant Registry as ToolRegistry
    participant Store as CanvasStoreImpl
    participant Undo as useCanvasUndo

    Harness->>Registry: dryRun(delete_elements, episode)
    Registry->>Store: 读取当前快照计算级联删除（含 Scene 子元素与连线）
    Registry-->>Harness: 预演删除范围，含级联影响
    Harness-->>User: 已有元素至少 3 项或涉及受保护目标时请求确认
    alt 用户拒绝删除或等待超时
        User->>Harness: reject()
        Harness-->>Store: 零写入，画布保持原状
    else 用户确认删除
        User->>Harness: approve()
        Harness->>Harness: 复核删除目标与确认时一致
        Harness->>Registry: execute(delete_elements, episode)
        Registry->>Store: applyTransaction(deleteTx)
        Store-->>User: 画布原子删除并生成撤销锚点
    end

    opt 后续用户按轮次撤回 AI 改写
        User->>Undo: previewEpisodeRevert(episode)
        Undo-->>User: 影响元素数与人工后续编辑冲突检查
        User->>Undo: revertEpisode(episode)
        Undo->>Store: applyTransaction(inverseTx with reverts)
    end
```

### 3.3 多人实时协同（`/ws/collab` + HLC/LWW 收敛）

```mermaid
sequenceDiagram
    autonumber
    actor Alice as 本地创作者 (Alice)
    participant StoreA as CanvasStoreImpl (A)
    participant ClientA as CanvasCollabClient (A)
    participant Relay as CollabRelayServer (/ws/collab)
    participant ClientB as CanvasCollabClient (B)
    participant StoreB as CanvasStoreImpl (B)

    ClientA->>Relay: WebSocket Upgrade + join(roomId, peerA)
    ClientB->>Relay: WebSocket Upgrade + join(roomId, peerB)
    Relay-->>ClientA: presence(peers=[A, B])
    Relay-->>ClientB: presence(peers=[A, B])

    Alice->>StoreA: applyTransaction(txA with HLC_A)
    StoreA-->>ClientA: 订阅触发本地事务外发
    ClientA->>Relay: tx(txA)
    Relay->>ClientB: 广播 tx(txA)
    ClientB->>ClientB: nextHlcRemote() & 按 (HLC, actorId) 执行元素级 LWW 仲裁
    ClientB->>StoreB: applyTransaction(mergedTx)
    StoreB-->>ClientB: 更新本地画布并保留归因色标
```
