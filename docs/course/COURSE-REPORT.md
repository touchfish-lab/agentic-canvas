# 《软件工程》课程设计实验报告：Agentic Canvas 智能协作画布系统

> **课题名称**：Agentic Canvas —— 支持 AI Agent 协作的面向对象智能画布系统<br>
> **团队规模与角色分工**：3 人团队 —— 组长/架构师 `[待填写]` · AI 工程师 `[待填写]` · 配置管理员/测试经理 `[待填写]`<br>
> **配套交付物**：[完整 UML 2.x 建模专档](UML-MODELING.md) · [团队贡献量百分比表](TEAM-CONTRIBUTION-TEMPLATE.csv) · [路演讲稿与 3 分钟视频分镜指南](ROADSHOW-AND-DEMO-GUIDE.md)

---

## 目录

- [1 面向对象基本概念](#1-面向对象基本概念)
- [2 面向对象编程语言基础](#2-面向对象编程语言基础)
- [3 开发工具与项目管理](#3-开发工具与项目管理)
- [4 需求分析](#4-需求分析)
- [5 UML 系统建模](#5-uml-系统建模)
- [6 数据库设计](#6-数据库设计)
- [7 目标软件核心类及软件构架设计](#7-目标软件核心类及软件构架设计)
- [8 界面设计与实现](#8-界面设计与实现)
- [9 主程序设计与实现](#9-主程序设计与实现)
- [10 功能实现列表](#10-功能实现列表)
- [11 软件测试与优化](#11-软件测试与优化)
- [12 软件部署与发布](#12-软件部署与发布)
- [13 项目总结与经验分享](#13-项目总结与经验分享)
- [14 课程回顾与拓展学习](#14-课程回顾与拓展学习)
- [15 参考文献](#15-参考文献)
- [16 智能体设计专章](#16-智能体设计专章)

---

## 1 面向对象基本概念

面向对象方法（Object-Oriented Methodology, OOM）以高内聚的对象作为软件构造基本单元，通过**抽象、封装、继承、多态**四项核心机制控制复杂系统的演化成本：

1. **抽象（Abstraction）**：从人机协作白板业务中提炼出画布存储契约（`CanvasStore`）、不可变归因事务（`AttributedTransaction`）、智能体推理运行时（`AgentRuntime`）、工具注册表（`ToolRegistry`）、结构体检规则策略（`CanvasInspectionRule`）与泛型持久化仓储（`Repository<TEntity, TKey>`）等核心接口，隔离底层通信协议与存储介质细节。
2. **封装（Encapsulation）**：`CanvasStoreImpl` 将底层状态容器（`zustandStore`）与订阅者集合（`listeners`）声明为 `private`，对外仅返回递归 `deepFreeze` 冻结的只读快照，强制一切状态变更经过唯一写入口 `applyTransaction` 完成结构不变量校验；服务端 `PersistenceApiController`、`ProviderProxyController` 与 `LlmCacheCoordinator` 同样将路由状态与缓存策略私有化封装。
3. **继承（Inheritance）**：服务端数据访问层定义泛型抽象基类 `BaseRepository<TEntity, TKey>`，统一封装数据库连接获取、嵌套事务执行与 `count()` 统计，`CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository`、`RuntimeSettingsRepository` 五个实体仓储子类继承基类并专注各自领域映射；画布异常体系亦由 `CanvasStoreError` 派生 `StoreAttributionError`、`StoreInvariantError` 与 `StoreOperationError`。
4. **多态（Polymorphism）**：
   - 推理层基于 `AgentRuntime` 与 `ProviderAdapter` 双层多态无缝切换 `MockAgentRuntime`（离线脚本/规划运行时）与 `ProviderRuntime`（挂载 `OpenAICompatibleAdapter` 或 `AnthropicAdapter`）；
   - 规则型智能体基于 `CanvasInspectionRule` 接口由 `CanvasRuleEngine` 多态调度 `IsolatedNodeRule`、`OverlappingElementsRule`、`HierarchyDisorderRule`、`DuplicateContentRule`、`UnnamedShapeRule` 五类策略实例，满足开闭原则（OCP）；
   - 客户端存储基于 `NamespaceStorageService` 在 `LocalStorageNamespaceAdapter` 与 `MemoryStorageAdapter` 间透明切换。

---

## 2 面向对象编程语言基础

系统全栈采用 **TypeScript 6（严格模式 `strict: true`）** 开发，前端运行于 React 19 + Vite 8，后端运行于 Node.js（24 LTS / 26）原生 HTTP/WebSocket 与内置 `node:sqlite`：

- **接口契约与判别联合类型**：利用 `interface`、`abstract class`、判别联合（如 `CanvasElement` 覆盖 `text | shape | image | connector | scene` 五类元素，`ToolExecutionResult` 区分 `ok: true | false`）与自定义类型守卫，在编译阶段杜绝非法属性访问。
- **泛型约束与访问修饰符**：通过 `BaseRepository<TEntity, TKey = string>` 与复合主键 `HistoryKey = readonly [sessionId: string, id: string]` 实现编译期类型安全的 CRUD；严格使用 `private`、`protected`、`public` 与 `readonly` 约束类成员可见性。
- **ESM 单向模块化**：前后端统一采用 ESM 模块体系，所有跨子系统契约收敛于 `src/shared/`，通过 `npm run typecheck` 同时覆盖前端、服务端与评测脚本三套 TypeScript 工程配置。

---

## 3 开发工具与项目管理

| 类别 | 工具 / 工程规范 | 在本项目中的落地方式 |
| --- | --- | --- |
| **构建与运行环境** | Node.js 24+/26、Vite 8、TypeScript 6 | 开发态热更新、生产静态资产打包与独立 Node 服务端编译 |
| **版本控制与协作** | Jujutsu (`jj`) + GitHub PR & Issues | 基于 `feat/*`、`fix/*` 书签推进原子化小步提交，主干保护 + CI 必过门禁 |
| **规格驱动开发** | OpenSpec (`@fission-ai/openspec@1.14.0`) | 功能变更先行编写 `proposal` / `specs` / `design` / `tasks` 并通过 `--strict` 校验 |
| **多维质量门禁** | ESLint、Prettier、Vitest 5、`fast-check`、Playwright | 覆盖静态规范、单元/集成测试、混沌属性测试、69 项真机 E2E 矩阵与 35/105 题 AI 评测 |
| **容器化交付** | Docker + Docker Compose | 多阶段 Alpine 镜像、非 root `node` 运行、命名数据卷 `agentic_data` 与 HTTP 健康探针 |

---

## 4 需求分析

### 4.1 业务痛点与系统目标

传统可视化白板软件高度依赖人工拖拽与连线对齐，缺乏面向拓扑结构的自动理解与批量重构能力；而常见 AI 对话助手仅停留在纯文本回复，无法感知画布空间坐标、选区上下文与人机协作历史，更无法在保证安全不误删的前提下直接操控画布。此外，纯浏览器 `localStorage` 存储方案受限于约 5MB 配额与浏览器隔离，既无法跨浏览器持久化恢复，也无法为大模型推理提供服务端缓存加速。

因此，本系统确立的核心目标是构建一款**纯面向对象建模、内嵌双引擎智能体闭环、具备 SQLite 关系型数据库持久化与一键容器化部署能力的人机协同智能画布系统**。

### 4.2 参与者分析

| 参与者 | 角色类型 | 核心诉求与交互边界 |
| --- | --- | --- |
| **本地创作者（Local Creator）** | 主要业务角色 | 手工建模与精确几何调整；通过自然语言、`@` 元素点名、`/` 技能驱动 AI 生成与修图；审阅批量删除红框确认并按轮次撤回；管理多画布与数据库缓存 |
| **远端协作者（Remote Peer）** | 协同业务角色 | 通过共享房间链接加入 `/ws/collab`，实时收发增量事务、观察在线成员并通过归因色标区分“我 / AI / 协作者”改动 |
| **模型与搜索服务（LLM / Ollama）** | 外部支撑系统 | 经服务端同源代理 `/api/openai/*`、`/api/anthropic/*`、`/api/web-search` 提供流式工具规划与检索结果，API Key 严格隔离在服务端 |

### 4.3 功能需求规约（FR）

- **FR1 自研矢量画布引擎与多会话管理**：不依赖任何第三方白板库，自研 5 类元素模型（文本、6 种几何形状、图片、正交避让连线、结构化 `scene` 容器）、框选对齐、检查器精确几何输入与宽高比锁定等比缩放、三级语义缩放（LOD）、缩略小地图连续拖拽、最近画布按名称搜索切换及 SVG / PNG / JSON / `.repro.json` 导出。
- **FR2 智能体感知-决策-执行深度闭环**：实时采集画布摘要、当前选区与 `@` 提及目标（联动上下文光圈高亮），在推理阶段边生成工具参数边投射**流式生长虚影**，经 `DefaultToolRegistry` 双阶段校验后生成不可变 `AttributedTransaction` 原子写回画布并弹出原地改动回执 `ChangeReceipt`。
- **FR3 人机安全护栏与离线规则自愈**：支持运行中实时 `steer` 纠偏、步数上限（12 步）与连续同类工具报错（3 次）死循环熔断、`delete_elements` 级联删除 `>= 3` 元素的 `dryRun` 原地红框确认、按 `episode` 保留人工编辑的精准逆向撤回，以及空闲 `2.5s` 自动浮现的右下角静默体检胶囊 `HealthCapsule`（覆盖 5 类病灶、6 条几何/拓扑决策分支）。
- **FR4 多人实时协同**：基于 `/ws/collab` WebSocket 纯中继、Kulkarni 混合逻辑时钟（HLC）与 `ElementLwwTracker` 元素级 LWW 状态半格实现多端乱序并发强最终一致收敛，断网自动降级单机编辑。
- **FR5 SQLite 关系型持久化与推理缓存面板**：服务端基于 SQLite 持久化多画布会话、归因事务、Agent 事件与运行时设置，支持清空浏览器本地存储后的冷启动自动恢复、大模型流式 SSE 完整性缓存录制/分帧回放，并在「设置 → 存储」提供实时数据库与缓存管理面板。

### 4.4 非功能需求量化指标（NFR）

| 维度 | 量化指标要求 | 验证手段 |
| --- | --- | --- |
| **数据一致性与容量** | 单画布保留最近 200 条事务、1000 条 Agent 事件，`llm_cache` 默认上限 500 条（TTL 24h）；非法连线自环/悬空 100% 拒写回滚 | `repositories.test.ts`、`fuzz-invariants.test.ts` |
| **性能响应** | 离线规则体检与无头工作流单题评测 P95 耗时 `< 10 ms`；命中 `llm_cache` 时跳过上游网络往返毫秒级分帧回放 | `npm run eval:mock`、`provider-proxy.test.ts` |
| **安全与隐私** | 浏览器端零 API Key 明文；`.data/provider-config.json` 强制 `0600` 权限；图片代理与联网搜索 100% 拦截私网/环回/云元数据 SSRF | `provider-config.test.ts`、`image-proxy.test.ts` |
| **可访问性与主题** | 内置 8 套浅/深声明式主题预设，正文与控件满足 WCAG AA 对比度 `>= 4.5:1` 且可见文案零内部元素 ID 外露 | `user-facing-copy-cleanup.test.tsx`、E2E 主题回归 |

---

## 5 UML 系统建模

> 完整大图与扩展规约另见 [UML-MODELING.md](UML-MODELING.md)；本节直接内嵌核心 **UML 2.x 用例图** 与 **核心全景类图**（智能体与 OO 系统交互的 **UML 2.x 顺序图** 内嵌于第 [16.5](#165-与-oo-系统的接口设计序列图) 节），确保实验报告独立导出 PDF 时三类 UML 图完整自包含。

### 5.1 UML 2.x 系统用例图

```mermaid
flowchart LR
    Creator["<<actor>> 本地创作者"]
    Peer["<<actor>> 远端协作者"]

    subgraph System["Agentic Canvas 智能协作画布系统"]
        UC1(["UC1 画布手工建模与几何编辑"])
        UC2(["UC2 多画布会话管理与导出"])
        UC3(["UC3 自然语言驱动智能体协同"])
        UC4(["UC4 批量删除红框拦截与按轮次撤回"])
        UC5(["UC5 离线规则体检与一键自愈"])
        UC6(["UC6 房间实时协同与 LWW 收敛"])
        UC7(["UC7 SQLite 会话与事务持久化"])
        UC8(["UC8 模型热配置与存储缓存监控"])
        UC9(["UC9 大模型流式响应缓存加速"])
    end

    LLM["<<external system>> 大模型与搜索服务"]

    Creator --> UC1 & UC2 & UC3 & UC5 & UC6 & UC8
    Peer --> UC6
    UC1 & UC2 & UC3 -. "<<include>>" .-> UC7
    UC3 -. "<<include>>" .-> UC9
    UC4 -. "<<extend>>" .-> UC3
    UC5 -. "<<extend>>" .-> UC3
    UC3 & UC8 --> LLM
```

### 5.2 UML 2.x 核心全景类图

```mermaid
classDiagram
    class Repository~TEntity, TKey~ {
        <<interface>>
        +count(): number
        +findById(id: TKey): TEntity | null
        +deleteById(id: TKey): boolean
    }
    class BaseRepository~TEntity, TKey~ {
        <<abstract>>
        #dbManager: SqliteDatabaseManager
        +count(): number
        +findById(id: TKey)*: TEntity | null
        +deleteById(id: TKey)*: boolean
    }
    class SqliteDatabaseManager {
        -dbPath: string
        -db: DatabaseSync | null
        +runInTransaction~T~(work: Function): T
        +getEngineDiagnostics(): SqliteEngineDiagnostics
    }
    class CanvasSessionRepository
    class TransactionRepository
    class AgentEventRepository
    class LlmCacheRepository
    class RuntimeSettingsRepository
    class PersistenceService {
        +getHealth(): DatabaseHealthSummary
        +saveSessionsState(payload: unknown): PersistedSessionsState
        +isLlmCacheEnabled(): boolean
        +setLlmCacheEnabled(enabled: boolean): DatabaseCacheSummary
    }
    class PersistenceApiController {
        +handle(request: Request): Promise~Response~
    }
    class LlmCacheCoordinator {
        +tryReplay(cacheKey: string): Response | null
        +wrapCachingStream(body: ReadableStream, meta: LlmCacheWriteMeta): ReadableStream
    }
    class ProviderProxyController {
        +handle(request: Request): Promise~Response~
    }

    class CanvasStore {
        <<interface>>
        +getSnapshot(): CanvasStoreSnapshot
        +applyTransaction(tx: AttributedTransaction): TransactionApplyResult
    }
    class CanvasStoreImpl {
        -zustandStore: StoreApi
        -listeners: Set~CanvasStoreListener~
    }
    class AgentRuntime {
        <<interface>>
        +converse(input: ConversationInput): AsyncIterable~AgentEvent~
        +resume(callId: string, result: ToolExecutionResult): void
        +tools(): ToolDefinition[]
    }
    class ProviderRuntime
    class MockAgentRuntime
    class ToolRegistry {
        <<interface>>
        +execute(call: ToolCall, ctx: ToolExecutionContext): Promise~ToolExecutionResult~
        +dryRun(call: ToolCall, ctx: ToolExecutionContext): Promise~DryRunResult~
    }
    class DefaultToolRegistry
    class AgentHarness {
        +send(raw: string, options?: Object): AsyncIterable~HarnessEvent~
        +steer(raw: string): boolean
    }
    class CanvasInspectionRule {
        <<interface>>
        +detect(ctx: RuleInspectionContext): CanvasRuleFinding | undefined
    }
    class CanvasRuleEngine {
        +inspect(doc: CanvasDocument, opts?: InspectCanvasOptions): CanvasInspectionReport
    }

    Repository <|.. BaseRepository
    BaseRepository <|-- CanvasSessionRepository
    BaseRepository <|-- TransactionRepository
    BaseRepository <|-- AgentEventRepository
    BaseRepository <|-- LlmCacheRepository
    BaseRepository <|-- RuntimeSettingsRepository
    BaseRepository "1..*" o-- "1" SqliteDatabaseManager
    PersistenceService "1" *-- "1" SqliteDatabaseManager
    PersistenceService "1" *-- "5" BaseRepository
    PersistenceApiController "1" o-- "1" PersistenceService
    ProviderProxyController "1" *-- "0..1" LlmCacheCoordinator
    LlmCacheCoordinator "1" o-- "1" LlmCacheRepository
    CanvasStore <|.. CanvasStoreImpl
    AgentRuntime <|.. ProviderRuntime
    AgentRuntime <|.. MockAgentRuntime
    ToolRegistry <|.. DefaultToolRegistry
    AgentHarness "1" o-- "1" AgentRuntime
    CanvasRuleEngine "1" o-- "5" CanvasInspectionRule
```

---

## 6 数据库设计

### 6.1 选型依据与引擎配置

选用 **SQLite 关系型数据库（Node 内置 `node:sqlite` `DatabaseSync`）**：无需外部守护进程与跨平台 C++ 编译链，单文件持久化于 `.data/agentic-canvas.db`。连接初始化自动启用 `PRAGMA foreign_keys = ON`（强制参照完整性）、`PRAGMA journal_mode = WAL`（读写并发）、`PRAGMA synchronous = NORMAL` 与 `PRAGMA busy_timeout = 5000`，并通过 `SqliteDatabaseManager.runInTransaction` 实现外层 `BEGIN IMMEDIATE` + 内层 `SAVEPOINT sp_n` 的嵌套原子事务。

### 6.2 实体关系图（ER Diagram · Schema v3）

```mermaid
erDiagram
    CANVAS_SESSIONS ||--o{ CANVAS_TRANSACTIONS : "has (ON DELETE CASCADE)"
    CANVAS_SESSIONS ||--o{ AGENT_SESSION_EVENTS : "records (ON DELETE CASCADE)"
    SCHEMA_MIGRATIONS {
        integer version PK
        text name
        integer applied_at
    }
    CANVAS_SESSIONS {
        text id PK
        text title
        text document_json
        integer is_active
        integer created_at
        integer updated_at
    }
    CANVAS_TRANSACTIONS {
        text session_id PK, FK
        text id PK
        integer seq
        text origin
        text actor_id
        text episode
        text hlc
        text payload_json
        integer created_at
    }
    AGENT_SESSION_EVENTS {
        text session_id PK, FK
        text id PK
        text turn_id
        text kind
        integer seq
        text payload_json
        integer created_at
    }
    LLM_CACHE {
        text cache_key PK
        text provider
        text model
        text request_hash
        text response_json
        integer hit_count
        integer created_at
        integer expires_at
    }
    RUNTIME_SETTINGS {
        text key PK
        text value_json
        integer updated_at
    }
```

### 6.3 核心表结构、索引优化与多表聚合查询

1. **`schema_migrations`**：追踪增量迁移版本（v1 初始建表 → v2 历史表升级 `(session_id, id)` 联合主键支持复制画布 → v3 新增缓存时间/过期索引与 `runtime_settings` 表）。
2. **`canvas_sessions`**：存储画布标题、`CanvasDocument` JSON 快照与唯一活跃标记 `is_active`（建有 `idx_canvas_sessions_updated_at` 倒序索引）。
3. **`canvas_transactions`**：外键关联 `canvas_sessions(id) ON DELETE CASCADE`，建有 `(session_id, seq)` 与 `(session_id, episode)` 复合索引，单画布自动裁剪保留最新 200 条归因事务。
4. **`agent_session_events`**：外键关联 `canvas_sessions(id) ON DELETE CASCADE`，持久化对话、思考、工具调用与上下文压缩事件，单画布保留最新 1000 条。
5. **`llm_cache`**：以 `protocol:sha256(target, body)` 为主键缓存大模型完整 JSON/SSE 响应，建有 `(provider, model)`、`created_at DESC` 与 `expires_at` 三组索引，支持 500 条容量淘汰与过期主动清理。
6. **`runtime_settings`**：键值对持久化运行时热开关（`llm_cache_enabled`）与累计缓存命中/未命中请求计数。
7. **跨三表关联诊断查询**：`CanvasSessionRepository.listSessionDiagnostics()` 通过 `canvas_sessions LEFT JOIN canvas_transactions LEFT JOIN agent_session_events GROUP BY s.id` 一次性聚合每张画布的元素数、事务数与对话事件数，直供前端「设置 → 存储」面板展示。

---

## 7 目标软件核心类及软件构架设计

### 7.1 五层单向无环软件架构

```mermaid
flowchart TB
    App["表示与工作台组装层 (src/app/) — App / WorkbenchShell / SettingsDrawer / DatabaseStorageSection"]
    Agent["智能体内核层 (src/agent/) — AgentHarness / ProviderRuntime / MockAgentRuntime / AgentSession"]
    Tools["受控工具与规则策略层 (src/tools/) — DefaultToolRegistry / CanvasRuleEngine / 16 项内置工具"]
    Canvas["核心画布与协同引擎层 (src/canvas/) — CanvasStoreImpl / 正交排版 / ElementLwwTracker"]
    Server["同源服务端与 SQLite 持久层 (src/server/) — PersistenceApiController / PersistenceService / ProviderProxyController"]
    Shared["共享冻结契约层 (src/shared/) — CanvasDocument / AttributedTransaction / AgentRuntime / ToolProtocol"]

    App --> Agent & Tools & Canvas
    App -- "HTTP /api/* & WS /ws/collab" --> Server
    Agent --> Shared
    Tools --> Canvas & Shared
    Canvas --> Shared
    Server --> Shared
```

### 7.2 目标软件核心类职责与设计模式对照表

| 核心类 / 接口 | 精确源码路径 | 核心职责 | 应用设计模式 |
| --- | --- | --- | --- |
| `CanvasStoreImpl` | `src/canvas/store.ts` | 唯一画布状态容器、草稿态结构不变量校验、`deepFreeze` 快照与变更广播 | Observer / Immutable Snapshot |
| `ElementLwwTracker` & `CanvasCollabClient` | `src/canvas/collab/` | 维护元素级 `(HLC, actorId)` 状态半格与删除墓碑，经 `/ws/collab` 实时同步收敛 | State Machine / Mediator |
| `DefaultToolRegistry` | `src/tools/registry.ts` | 统一收口 16 项工具的 JSON Schema 结构校验、`execute` 正式执行与 `dryRun` 预演 | Registry / Command |
| `CanvasRuleEngine` & `CanvasInspectionRule` | `src/tools/insights/rule-engine.ts` | 编排 5 个独立规则策略类，隔离 `scene` 子元素与未定稿草稿并计算健康评分 | Strategy（开闭原则） |
| `AgentHarness` | `src/agent/harness/harness.ts` | 驱动多步感知-推理-执行循环、洋葱插件链、步数/死循环熔断与实时 `steer` 纠偏 | Chain of Responsibility |
| `ProviderRuntime` & `MockAgentRuntime` | `src/agent/runtime/` | 多态封装在线大模型流式 SSE 协议（OpenAI / Anthropic 适配器）与离线确定性规划 | Strategy / Adapter |
| `AgentSession` & `SessionRecorder` | `src/agent/session/` | 实现 `HarnessPlugin` 记录 append-only 事件溯源日志，支持按 `turn` 裁剪与 SQLite 水合 | Event Sourcing / Plugin |
| `SqliteDatabaseManager` | `src/server/db/database.ts` | 管理 `node:sqlite` 连接、WAL/外键 PRAGMA、Schema v1~v3 幂等迁移与嵌套 `SAVEPOINT` | Transaction Manager |
| `BaseRepository` 及 5 个子类 | `src/server/db/repositories.ts` | 实现 `Repository<T, K>` 接口，封装五张核心表的类型安全 CRUD、级联与容量裁剪 | Repository / Template Method |
| `PersistenceService` & `PersistencePayloadValidator` | `src/server/db/persistence-service.ts` | 组合五仓储、入库前校验连线端点与事务归因、聚合健康诊断与缓存热开关 | Facade / Validator |
| `PersistenceApiController` | `src/server/persistence-api.ts` | 面向对象封装 `/api/db/*` 路由分发，在独立 Node 宿主与 Vite 中间件间零差异复用 | Front Controller |
| `ProviderProxyController` & `LlmCacheCoordinator` | `src/server/provider-proxy.ts` | 服务端密钥隔离转发、JSON/SSE 流完整性守卫、分帧流式缓存回放与耗时统计 | Proxy / Coordinator |

---

## 8 界面设计与实现

系统采用**画布即主界面（Canvas-First）**现代桌面级工作台设计（`src/app/ui/`）：
- **空间优先工作区布局**：左侧可折叠导航与「最近画布」列表（支持按名称即时检索、键盘上下切换、就地重命名、复制与级联删除）；中央无限矢量舞台（支持三级语义缩放 LOD、缩略小地图 `Minimap` 连续拖拽避让、**流式生长虚影**与视口外贴边指引的**原地改动回执 `ChangeReceipt`**）；底部统一指令栏（收拢已配置模型选择器，支持 `+` / `@` / `/` 上下文菜单与元素拖入引用 Chip，空白画布首轮发送自动展开抽屉反馈进度）；右侧覆盖式三标签浮层抽屉 `WorkbenchDrawer`（**「AI 助手 / 属性 / 轨迹」**，其中检查器支持精确几何输入与宽高比锁定等比缩放）。
- **静默结构体检胶囊（`HealthCapsule`）**：取代传统刺眼常驻告警，仅在用户停手空闲满 `2.5s` 且存在非草稿结构病灶时于右下角温和浮现，支持悬停全量高亮受影响节点与一键交给 AI 修复。
- **独立居中设置弹窗与 SQLite 存储监控面板（`SettingsDrawer` + `DatabaseStorageSection`）**：含 `模型 / 搜索 / 外观 / 画布 / 协作 / 存储` 6 个子页；其中「存储」子页实时可视化展示 SQLite 连接状态、WAL/Schema 版本、4 维落库计数（画布/事务/对话事件/磁盘体积）、按画布关联统计明细，以及大模型流式响应缓存的免重启热开关、命中率、过期清理与一键清空操作。
- **主题与键盘效率**：内置 8 套浅/深主题预设与专注无界模式（`Ctrl/Cmd+Shift+F`），配备分区检索命令面板 `CommandPalette`（`Ctrl/Cmd+K`）与可搜索快捷键速查表 `ShortcutsHelp`（`?`）。

---

## 9 主程序设计与实现

### 9.1 归因事务单写闭环与前后端双写对账恢复

1. **本地首屏同步 + 服务端 SQLite 异步双写**：每次变更在同步写入浏览器 `localStorage`（由 `SaveStatusTracker` 监控配额写满告警并提供重试/备份导出）的同时，经 300ms 防抖推送至 `PUT /api/db/sessions (merge: true)` 与 `PUT /api/db/agent-sessions/:canvasId`。
2. **无本地缓存冷启动自动恢复**：当用户清空浏览器缓存或使用无痕窗口打开系统时，`reconcileSessionsOnStartup` 与 `App` 启动水合逻辑自动识别未编辑的初始空白草稿，直接用远端 SQLite 已持久化会话集合替换空白草稿并激活上次活跃画布，完整还原画布元素、撤销历史栈与 Agent 对话记录；若同 ID 画布在服务端存在更新版本（`remote.updatedAt > local.updatedAt`），亦自动热更新至前端。
3. **测试隔离保护**：Playwright 并行 E2E 通过 `AGENTIC_DB_AUTO_HYDRATE=0` 与 `ENABLE_LLM_CACHE=0` 隔离多 worker 并发状态，互不串扰。

### 9.2 双宿主同源架构（`src/server/index.ts` & `vite.config.ts`）

独立 Node 生产服务器（默认端口 `8787`）与 Vite 开发服务器（默认端口 `5173`）挂载同一套 `PersistenceApiController`、`ProviderProxyController`、`ProviderConfigStore` 与 `CollabRelayServer`，同时对第三方 OpenAI 兼容网关环境变量严格隔离 DeepSeek 原生搜索密钥回退，确保开发调试、容器部署与离线兜底行为 100% 一致。

---

## 10 功能实现列表

> 按课程纲要要求，下表第 3 行**单独一行列出「智能体功能」**。

| 序号 | 功能模块 | 具体实现能力摘要 | 对应核心代码路径 | 完成状态 |
| --- | --- | --- | --- | --- |
| 1 | 自研画布建模与交互引擎 | 5 类矢量元素、正交避让连线、Scene 结构化排版（导图/时间线/对比表）、LOD 缩放、等比几何检查器、小地图连续拖拽、8 套主题与 SVG/PNG/JSON/`.repro.json` 导出 | `src/canvas/`、`src/app/ui/` | 已完成 |
| 2 | 多画布会话与保存状态追踪 | 最近画布搜索与键盘切换、新建去重、重命名、复制、级联删除、`SaveStatusTracker` 配额异常重试与备份 | `src/app/canvasSessions.ts`、`src/app/saveStatus.ts` | 已完成 |
| 3 | **智能体功能** | **多供应商流式 Runtime（DeepSeek / OpenAI 兼容 / Anthropic / 本地 Ollama / Mock）、`AgentHarness` 洋葱中间件与死循环熔断、运行中实时 Steering、`@`/`/` 分层上下文裁剪注入、流式生长虚影、16 项注册表工具、`dryRun` 批量删除（`>=3`）原地红框拦截、按 `episode` 精准撤回、`CanvasRuleEngine` 5 类规则策略（6 条判定分支）+ 静默体检胶囊一键自愈、`LlmCacheCoordinator` SQLite 流式 SSE 完整性响应缓存** | `src/agent/`、`src/tools/`、`src/server/provider-proxy.ts` | **已完成** |
| 4 | SQLite 数据库持久化与存储面板 | Schema v3 六张表与幂等迁移、`BaseRepository` 面向对象仓储分层、`PersistenceService` 结构校验与跨三表聚合诊断、冷启动自动恢复、「设置 → 存储」数据库与缓存可视化管理面板 | `src/server/db/`、`src/server/persistence-api.ts`、`src/app/ui/DatabaseStorageSection.tsx` | 已完成 |
| 5 | 轻量多人实时协同 | `/ws/collab` 房间纯中继、在线成员 Presence、Kulkarni HLC 时钟与 `(HLC, actorId)` 元素级 LWW 状态半格收敛 | `src/server/collab-relay.ts`、`src/canvas/collab/` | 已完成 |
| 6 | 容器化部署与安全配置中心 | 多阶段 `Dockerfile` + `docker-compose.yml` 命名卷一键启动、应用内多服务商档案 `0600` 热配置、连通性探测与全链路 SSRF 防护 | `Dockerfile`、`docker-compose.yml`、`src/server/provider-config.ts` | 已完成 |

---

## 11 软件测试与优化

系统构建了五层自动化质量保障与智能体决策正确性验证体系：

1. **L1 静态规范与单元/集成测试（Vitest）**：`npm run lint`（ESLint 零错误）、`npm run format:check`、`npm run typecheck` 全量通过；Vitest 覆盖 **181 个测试文件**（`node` + `jsdom` 双环境，逾 1,440 条测试用例），全面验证画布不变量、OOP 策略多态、SQLite v1~v3 迁移/级联/回滚、SSE 断流防脏缓存守卫、第三方网关搜索密钥隔离与设置存储面板交互。
2. **L2 属性基混沌测试（`fast-check`）**：随机生成人机混合创建/更新/连线/删除与按轮次逆向撤回序列（`fuzz-invariants.test.ts`），以及多副本窄时间窗乱序重复协同序列（`fuzz-collab-lww.test.ts`），验证结构不变量恒成立且多端 100% 收敛一致。
3. **L3 真机 Chromium 功能追踪矩阵（`69/69`）**：覆盖 F1~F9 共 **69 个用户可见功能点**（分布为 `6 / 13 / 4 / 12 / 2 / 3 / 2 / 7 / 20`，对应 43 个 Playwright E2E 规格文件），通过 `npm run test:matrix` 强制核验 **69/69（100.0%）** 绑定覆盖。
4. **L4 智能体决策正确性无头评测（`35` 题 Golden + `105` 题抗饱和扰动）**：在纯 Node 环境组装真实 `CanvasStoreImpl` + `DefaultToolRegistry` + `AgentHarness`，通过 G1（执行与自纠）、G2（规则健康分）、G3（必调/禁调工具轨迹与选区外零误伤）裁判层对 W1~W6 共 **35 道黄金基准题**（及叠加 24 节点噪点与长历史垫片的 **105 道扰动压测题**）自动评分，实测 **`35/35`（`Pass@1 = 100.0%`，`Pass^1 = 100.0%`，平均综合得分 `98.8`，终态平均健康分 `96.7/100`，选区外零误伤率 `100.0%`，P95 耗时 `< 10 ms`）**。
5. **L5 定向变异探针审计（`8/8` 击杀）**：`scripts/audit-test-gaps.ts` 对连线自环、LWW 墓碑全序、规则引擎场景隔离、回环写权限守卫、批量删除阈值与死循环熔断器等 **8 项核心守卫（`M1`~`M8`）** 注入代码变异，验证测试套件 **100% 击杀**。

---

## 12 软件部署与发布

系统支持开箱即用的 **Docker-Compose 一键自包含启动**（技术底线 ⑥）：

1. **多阶段精简镜像（`Dockerfile`）**：基于 `node:24-alpine`，构建阶段执行前端 `dist/` 与独立服务端 `build/server/` 编译并裁剪开发依赖；运行阶段以非 root 用户 `USER node` 启动，默认开启 `ENABLE_LLM_CACHE=1` 并内置 `/api/health` 健康检查探针。
2. **命名数据卷与热配置友好编排（`docker-compose.yml`）**：
   - 使用 Docker 命名数据卷 `agentic_data:/app/.data` 持久化 SQLite 数据库文件（`agentic-canvas.db`）与 `0600` 供应商配置，自动继承镜像内 `node:node` 属主权限，彻底避免全新 Linux 宿主机挂载空目录时的 root 权限写失败；
   - 默认将宿主机端口安全绑定于本机回环 `127.0.0.1:8787:8787` 并配合容器内 `ALLOW_REMOTE_PROVIDER_CONFIG=1`，使宿主机浏览器经 Docker 网桥访问时可直接通过页面「设置 → 模型」热配置密钥与切换模型；
   - 执行 `docker compose up -d --build` 一键启动；执行 `docker compose --profile local-llm up -d --build` 可同步拉起 `ollama` 本地开源大模型容器（容器内服务地址填 `http://ollama:11434/v1`），实现 100% 离线自包含运行。

---

## 13 项目总结与经验分享

1. **单一写入路径与归因事务流是人机协同的基石**：将人工手势、AI 多步工具调用、远端协作者增量以及逆向撤回统一建模为不可变 `AttributedTransaction`，使撤销重做、三方归因透镜、LWW 冲突消解与 SQLite 持久化得以围绕同一数据结构闭合演进。
2. **面向对象策略化与规格先行显著降低重构风险**：依托 OpenSpec 规格校验与 `jj` 原子化小步提交，将规则引擎策略化、持久化层 Repository 化以及接入流式 SSE 缓存的过程中，原有上千条单测与 69 项功能矩阵保持零回归。
3. **可观测性决定工程说服力**：将后台运行的 SQLite 引擎参数、跨表统计与 LLM 缓存命中率直观呈现在「设置 → 存储」面板中，使持久化与缓存优化在现场演示和运维诊断中一目了然。

---

## 14 课程回顾与拓展学习

通过完整践行《软件工程》课程“需求分析 → UML 2.x 面向对象建模 → 严格类型编码 → 五层自动化测试与 AI 评测 → Docker 容器化部署”的工程闭环，团队深刻认识到：**AI 原生软件并不是用大模型替代软件工程，而是对接口契约、确定性边界校验、容错熔断与可回滚架构提出了更高标准**。未来可进一步拓展跨画布 SQLite FTS5 / 向量持久化检索与多智能体角色分工协同。

---

## 15 参考文献

1. Erich Gamma, Richard Helm, Ralph Johnson, John Vlissides. *Design Patterns: Elements of Reusable Object-Oriented Software*. Addison-Wesley, 1994.
2. Martin Fowler. *Patterns of Enterprise Application Architecture*. Addison-Wesley, 2002.
3. Sandeep S. Kulkarni, Murat Demirbas, et al. *Logical Physical Clocks and Consistent Snapshots in Globally Distributed Databases*. SUNY Buffalo Technical Report, 2014.
4. OMG. *Unified Modeling Language (OMG UML) Specification, Version 2.5.1*. Object Management Group, 2017.
5. Node.js Documentation. *SQLite (`node:sqlite`) & Web Streams API*, 2025.
6. Anthropic & OpenAI Documentation. *Tool Use / Function Calling & Server-Sent Events Streaming Specifications*, 2025.

---

## 16 智能体设计专章

### 16.1 智能体类型与目标

本系统构建了**大模型驱动型（开源/本地 LLM + SQLite 流式缓存）与规则策略型（`CanvasRuleEngine` 5 类病灶、6 条决策分支）深度融合的混合智能体**：
- **大模型生成与改写智能体**：支持接入 DeepSeek、Qwen（本地 Ollama）、Claude、OpenAI 等模型，完成“自然语言 + 选区/`@` 提及上下文 → 结构化画布事务 / 场景排版 / 协同历史汇报文案生成”，并通过 `LlmCacheCoordinator` 与 SQLite `llm_cache` 表实现流式响应缓存复用（满足技术底线 ④.d）。
- **确定性规则自检智能体**：`CanvasRuleEngine`（`src/tools/insights/rule-engine.ts`）聚合 5 个面向对象规则类，共包含 **6 条独立几何与拓扑决策分支**——① 孤立节点检测（`IsolatedNodeRule`，无连线时满 3 个自由图形触发防初期误报）；② 包围盒重叠遮挡检测（`OverlappingElementsRule`，交集占比 `> 30%`）；③a 有向边双向直接互连环路检测（`HierarchyDisorderRule` 子分支 1）；③b 主轴流向 `24px` 逆序折返检测（`HierarchyDisorderRule` 子分支 2）；④ 同类型重复文案检测（`DuplicateContentRule`，桶大小 `>= 2`）；⑤ 已定稿空白图形检测（`UnnamedShapeRule`，自动豁免 `draftElementIds` 草稿），并辅以 `guardSceneRouting`（单轮散建 `>= 8` 元素自动引导改调 `create_scene`），远超纲要 `≥ 3` 种决策分支要求（满足技术底线 ④.a）。

### 16.2 环境-感知-决策-执行循环

```mermaid
flowchart LR
    Env["环境 (Environment)\nCanvasStoreImpl 冻结快照 + 协同房间"]
    Perceive["感知 (Perception)\nbuildCanvasContext 分层裁剪\n选区 / @提及光圈 / search_elements / inspect_canvas"]
    Decide["决策 (Decision)\nAgentHarness 洋葱循环 + 滑动摘要压缩\nProviderRuntime + SQLite llm_cache"]
    Guard["安全门禁 (Safety Guards)\n12步/3连错熔断 + guardSceneRouting\nSchema 校验 + dryRun 批量删除>=3 红框确认"]
    Act["执行 (Execution)\n流式生长虚影 -> DefaultToolRegistry.execute\nAttributedTransaction 原子写回 Store & SQLite"]

    Env --> Perceive --> Decide --> Guard --> Act --> Env
```

### 16.3 知识表示与数据结构

1. **空间与拓扑世界模型（`CanvasDocument`）**：以强类型字典 `elements: Readonly<Record<ElementId, CanvasElement>>` 表示节点、连线端点引用与 `SceneSpec` 语义结构（思维导图树、时间线序列、对比表矩阵）。
2. **分层感知上下文（`<canvas_context>` XML/结构化视图）**：按优先级组织为 `summary`（全局统计与包围盒）、`selected`（当前选区，最高优先级免裁剪）、`mentioned`（用户 `@` 点名节点，免裁剪）、`nearby`（锚点邻近 8 节点）、`elementIndex`（空间排序目录）与 `history`（剔除已撤回轮次后的有效变更摘要）。
3. **因果归因与记忆日志**：`AttributedTransaction` 记录 `origin: 'user' | 'agent'`、`episode` 与 `hlc`；`AgentSessionEvent` 以 append-only 事件流记录每轮推理、工具出入参及 `compaction` 压缩摘要；`LlmCacheEntry` 存储请求 SHA-256 指纹、响应文本、上游耗时与累计命中次数。

### 16.4 算法/模型选型与训练流程

- **基座模型选型与免微调上下文工程**：系统选用原生支持 Tool Calling 的开源大模型（如 `deepseek-chat` / `deepseek-flash` 或本地 Ollama `qwen2.5`）作为推理基座。针对结构化画布操控任务，采用**免参数微调的提示词工程 + `/` 领域技能注入（Skill Catalog）+ 双阶段 Schema 自纠回传 + SQLite 响应缓存**技术路线：当模型首次生成参数不合法时，`DefaultToolRegistry` 将精确到 JSON Pointer 路径的中文校验错误作为 `tool_result` 回传模型触发单轮自纠，无需昂贵离线微调即可获得高确定性结构化输出。
- **确定性几何排版与正交避让算法（`src/canvas/layout/`）**：由模型专注语义提炼，将精确坐标计算交由本地确定性布局算法完成，从根源消除大模型心算像素坐标导致的节点重叠。
- **SSE 流完整性缓存与分帧回放算法（`LlmCacheCoordinator`）**：对上游流式响应在旁路缓冲的同时执行 `isCacheablePayload` 完整性校验（要求包含 `[DONE]`、`finish_reason` 或 `message_stop` 且无流内 `error` 帧），杜绝断流残缺数据污染数据库；二次命中时按 `\n\n` 事件块构造 `ReadableStream` 分帧回放，并输出 `X-Agentic-Cache: HIT`、`X-Agentic-Cache-Hits` 与 `X-Agentic-Cache-Saved-Ms`。

### 16.5 与 OO 系统的接口设计（序列图）

智能体内核与 UI、画布存储及数据库层之间完全通过 `src/shared/` 面向对象接口解耦，核心交互序列图如下：

```mermaid
sequenceDiagram
    autonumber
    actor User as 本地创作者
    participant UI as App / useAgentHarness
    participant Harness as AgentHarness
    participant Runtime as AgentRuntime (Provider / Mock)
    participant Proxy as ProviderProxyController & LlmCacheCoordinator
    participant Registry as DefaultToolRegistry
    participant Store as CanvasStoreImpl
    participant Session as SessionRecorder & AgentSession
    participant DB as PersistenceApiController & PersistenceService

    User->>+UI: 发送自然语言指令（含选区 / @提及）
    UI->>+Harness: send(raw, options)
    Harness->>Store: getSnapshot() 读取冻结文档快照
    loop 多步推理循环 (step <= 12)
        Harness->>+Runtime: converse(input) / resume(callId, result)
        Runtime->>+Proxy: POST /api/openai/chat/completions (stream: true)
        Proxy-->>-Runtime: 命中 llm_cache 分帧回放 (HIT) 或转发上游并安全录制 (MISS)
        Runtime-->>-Harness: tool-call-args-delta (渲染流式虚影) & tool-call
        Harness->>+UI: executeTool(call, episode)
        opt delete_elements 预估级联删除 >= 3
            UI->>Registry: dryRun(call, ctx)
            UI-->>User: 原地红框确认（拒绝则返回失败结果零写入）
        end
        UI->>+Registry: execute(call, ctx)
        Registry->>+Store: applyTransaction(AttributedTransaction)
        Store-->>-Registry: { transactionId, affectedIds }
        Registry-->>-UI: ToolExecutionResult
        UI-->>-Harness: ToolExecutionResult
        Harness->>Session: onEvent(tool-finished)
    end
    Harness-->>-UI: turn-finished（展示原地改动回执 ChangeReceipt）
    Session->>DB: PUT /api/db/agent-sessions/:canvasId
    UI->>DB: PUT /api/db/sessions (SQLite WAL 事务持久化)
    UI-->>-User: 完成画布更新与状态反馈
```

### 16.6 性能评估

| 评估维度 | 测试方法与样本规模 | 实测结果 |
| --- | --- | --- |
| **标准工作流决策准确率** | `npm run eval:mock`（W1~W6 共 **35 道**端到端题集） | `Pass@1 = 100.0%`，`Pass^1 = 100.0%`（35/35 全部通过），平均综合得分 **98.8** |
| **抗饱和噪声压测稳定性** | `npm run eval:perturb`（叠加 24 节点外围噪点与长历史垫片，**105 道**题） | **105/105（100.0%）** 稳定通过 |
| **版面美观度与局部零误伤** | G2 规则引擎评分 + G3 选区外元素深度快照比对 | 终态平均健康分 **96.7 / 100**；选区外零误伤率 **100.0%** |
| **规则与编排执行耗时** | 单题完整多步感知-规划-校验-事务落库耗时分布 | 单题平均耗时 **2~3 ms**，P95 耗时 **< 10 ms** |
| **SQLite 流式缓存加速比** | `provider-proxy.test.ts` & 真实网关二次同上下文请求对比 | 二次请求上游网络调用次数降为 **0**，响应延迟由秒级网络推理降至本地 SQLite 毫秒级读取回放（`< 5 ms`） |

### 16.7 伦理与风险

1. **防误删与人类最终裁决权（Human-in-the-Loop）**：对影响 `>= 3` 个元素的批量删除强制执行 `dryRun` 原地红框高亮确认，并在每轮改动后提供保留人工后续编辑的 `episode` 级一键撤回，确保用户对画布资产拥有绝对控制权。
2. **间接提示词注入防御（Prompt Injection Mitigation）**：所有外部网页检索结果、图片 OCR 文本与画布内非信任文本均以不可信数据边界包裹隔离，严禁外部文本越权诱导执行清库操作（已通过 W6-04 / W6-05 红队注入评测）。
3. **密钥最小权限与网络边界安全**：所有第三方 API Key 仅以 `0600` 文件权限驻留服务端，前端页面与导出包（含 `.repro.json`）零密钥留存；第三方兼容网关密钥严格禁止跨源发往默认搜索端点；全量外部 URL 抓取均执行私网、环回与云元数据网段 SSRF 阻断。
