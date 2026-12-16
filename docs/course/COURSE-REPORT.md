# 《软件工程》课程设计实验报告：Agentic Canvas 智能协作画布系统

> **课题名称**：Agentic Canvas —— 支持 AI Agent 协作的面向对象智能画布系统<br>
> **小组信息**：组长 `[待填写]` · 架构师 `[待填写]` · 配置管理员 `[待填写]` · 测试经理 `[待填写]` · AI 工程师 `[待填写]`<br>
> **关联文档**：[UML 2.x 建模文档](UML-MODELING.md) · [团队贡献量模板](TEAM-CONTRIBUTION-TEMPLATE.csv) · [系统架构说明](../AGENT-ARCHITECTURE.md)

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

面向对象方法（Object-Oriented Methodology, OOM）以“对象”为基本构建单元，通过**抽象、封装、继承、多态**四项核心原则降低复杂软件系统的耦合度：

1. **抽象（Abstraction）**：提炼出画布文档（`CanvasDocument`）、归因事务（`AttributedTransaction`）、智能体运行时（`AgentRuntime`）、工具注册表（`ToolRegistry`）与持久化仓储（`BaseRepository`）等核心领域概念，隔离底层存储与大模型供应商差异。
2. **封装（Encapsulation）**：`CanvasStoreImpl` 将 `document` 与 `transactions` 状态设为私有字段，强制所有写操作经过 `applyTransaction` 原子校验后才能修改状态，杜绝外部直接篡改造成结构破坏。
3. **继承（Inheritance）**：服务端持久化层抽象出 `BaseRepository<TEntity, TKey>` 基类，统一连接管理、表计数与事务边界，`CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository` 继承复用公共基础设施。
4. **多态（Polymorphism）**：`AgentRuntime` 与 `NamespaceStorageService` 定义统一接口，支持在运行期无缝切换 `MockAgentRuntime`、OpenAI 兼容运行时、Anthropic 运行时，以及切换 `MemoryStorageAdapter` 与 `LocalStorageNamespaceAdapter` + 服务端 SQLite 适配器。

---

## 2 面向对象编程语言基础

本项目采用 **TypeScript（严格模式 `strict: true`）** 构建全栈应用，前端基于 React + Vite，后端基于 Node.js 原生 HTTP/WebSocket 与内置 `node:sqlite`：

- **静态类型与接口契约**：通过 `interface`、`abstract class`、联合类型（如 `CanvasElement` 联合 5 类元素）与类型守卫（`isConnectorElement` 等）在编译期捕获协议不一致问题。
- **泛型与访问控制**：`BaseRepository<TEntity, TKey>` 利用泛型参数约束实体与主键类型；通过 `private`、`protected`、`readonly` 明确类成员可见性与不可变数据边界。
- **模块化（ESM `NodeNext`）**：将公共领域契约（`src/shared/`）、画布引擎（`src/canvas/`）、智能体内核（`src/agent/`）、工具注册表（`src/tools/`）与服务端（`src/server/`）解耦拆分，避免循环依赖。

---

## 3 开发工具与项目管理

| 类别 | 工具 / 规范 | 在本项目中的作用 |
| --- | --- | --- |
| **构建与运行** | Node.js 24+/26、Vite 8、TypeScript 6 | 前端开发热更新、生产静态产物构建与独立 Node 宿主编译 |
| **版本控制** | Jujutsu (`jj`) + Git | 以 `add-database-support` bookmark 推进原子化小步提交与变基同步 |
| **规格驱动开发** | OpenSpec (`@fission-ai/openspec@1.14.0`) | 先行撰写 `proposal`/`specs`/`design`/`tasks` 并执行严格校验 |
| **自动化质量门禁** | ESLint、Prettier、Vitest 5、fast-check、Playwright | 覆盖静态规范、单元/集成测试、混沌属性测试、真机 E2E 与无头 AI 评测 |
| **容器化交付** | Docker + Docker Compose | 多阶段构建镜像，同源托管页面、API、协同中继与 SQLite 数据卷 |

---

## 4 需求分析

### 4.1 业务痛点与项目目标

传统白板工具仅支持人工绘图，AI 助手也往往停留在“文本问答”阶段，难以直接理解并安全改写结构化画布。同时，纯浏览器 `localStorage` 方案存在跨端口/跨浏览器无法共享、容量受限（~5MB）以及无大模型请求缓存的问题。

本系统旨在实现一款**人机协同智能画布**：用户通过自然语言指令、`+`/`@`/`/` 上下文提及与手势操作共同编辑画布；智能体在受控工具协议与中间件保护下完成感知、决策与原子修改；全量画布会话、归因事务与对话记忆统一持久化到服务端 SQLite 数据库。

### 4.2 功能需求（FR）与非功能需求（NFR）

- **FR1 画布建模与交互**：支持文本、6 种几何图形、图片、正交连线与场景容器（`scene`）的创建、编辑、框选对齐、三级语义缩放（LOD）与多画布会话管理（新建、重命名、复制、删除、导入/导出）。
- **FR2 智能体感知-决策-执行闭环**：读取画布摘要、选区与 `@` 提及上下文，通过 `ToolRegistry` 调度建图、排版、连线、检索、离线体检等工具，实时呈现流式虚影与原地改动回执。
- **FR3 可控性与安全护栏**：支持执行前 `dryRun` 预览、批量删除（`>= 3` 含级联元素）原地红框拦截确认、运行中实时 Steering 纠偏，以及按 `episode` 精准撤回 AI 轮次而不误伤人工编辑。
- **FR4 多人实时协同**：基于 `/ws/collab` 房间中继与 `(HLC, actorId)` 元素级 LWW 收敛，支持断网降级与协同归因透镜。
- **FR5 持久化与缓存**：服务端 SQLite 持久化多画布、事务流与 Agent 事件，并在模型代理层支持基于 SQLite 的响应缓存与统计。
- **NFR 质量与安全**：静态类型 100% 校验、API Key 仅以 `0600` 权限留存服务端（浏览器零明文）、SSRF 私网/元数据拦截、单次规则评测 P95 耗时控制在毫秒级。

---

## 5 UML 系统建模

系统完整 UML 2.x 用例图、核心类图（服务端 OOP 持久化层 + 画布/协同/智能体层）与三条关键顺序图（感知-决策-执行与缓存、批量删除拦截与撤回、多人实时协同）已独立成档，详见 [UML-MODELING.md](UML-MODELING.md)。

---

## 6 数据库设计

### 6.1 选型依据

选用 **SQLite（Node 内置 `node:sqlite` `DatabaseSync`）**：零额外原生编译依赖与独立数据库进程，单文件落盘 `.data/agentic-canvas.db` 配合 WAL 日志模式与外键级联约束，天然满足课程大作业“真实关系型数据库持久化”与“Docker-Compose 一键自包含启动”的双重要求。

### 6.2 实体关系图（ER Diagram）

```mermaid
erDiagram
    CANVAS_SESSIONS ||--o{ CANVAS_TRANSACTIONS : "has (CASCADE)"
    CANVAS_SESSIONS ||--o{ AGENT_SESSION_EVENTS : "records (CASCADE)"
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
        text id PK
        text session_id PK, FK
        integer seq
        text origin
        text actor_id
        text episode
        text hlc
        text payload_json
        integer created_at
    }
    AGENT_SESSION_EVENTS {
        text id PK
        text session_id PK, FK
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
```

### 6.3 核心表结构与迁移策略

1. `schema_migrations`：记录已应用的 DDL 版本，确保幂等升级。
2. `canvas_sessions`：存储画布元数据、完整 `CanvasDocument` JSON 快照与活跃状态 `is_active`。
3. `canvas_transactions`：以 `(session_id, id)` 为联合主键，按 `(session_id, seq)` 索引存储归因事务（上限 200 条/画布），支持按 `episode` 检索与随会话级联删除。
4. `agent_session_events`：以 `(session_id, id)` 为联合主键，按 `(session_id, seq)` 索引存储 Agent 对话、思考、工具调用、上下文与压缩事件（上限 1000 条/画布）。
5. `llm_cache`：以 `protocol:sha256(target, body)` 为主键缓存大模型 JSON/SSE 响应，支持 TTL 过期清理、500 条容量上限与 `hit_count` 统计。

---

## 7 目标软件核心类及软件构架设计

### 7.1 五层解耦架构

1. **共享契约层（`src/shared/`）**：定义 `CanvasDocument`、`AttributedTransaction`、`ToolProtocol`、`AgentRuntime` 冻结接口。
2. **核心画布引擎层（`src/canvas/`）**：`CanvasStoreImpl`、`checkStructureInvariants`、正交连线与排版引擎、`CanvasCollabClient`、SVG/PNG 导出。
3. **智能体与工具层（`src/agent/`、`src/tools/`）**：`AgentHarness` 洋葱中间件管道、`AgentSession`、`SessionRecorder`、`ToolRegistry` 与离线规则体检引擎。
4. **应用工作台层（`src/app/`）**：`App`、`WorkspaceShell`、`SaveStatusTracker`、`remotePersistence` 双写对账适配器与 8 套声明式主题。
5. **服务端宿主与持久层（`src/server/`）**：`SqliteDatabaseManager`、`BaseRepository` 及其 4 个子类、`PersistenceService`、`handlePersistenceApi`、`handleProviderProxy`、`CollabRelayServer`。

### 7.2 核心类职责与设计模式

| 核心类 | 所属模块 | 核心职责 | 应用的设计模式 |
| --- | --- | --- | --- |
| `CanvasStoreImpl` | `src/canvas/store.ts` | 唯一画布状态容器、事务校验与订阅通知 | Observer / Immutable Snapshot |
| `SqliteDatabaseManager` | `src/server/db/database.ts` | 连接生命周期、WAL/外键配置、嵌套 `SAVEPOINT` 事务与迁移 | Singleton/Manager / Transaction Script |
| `BaseRepository` 及其子类 | `src/server/db/repositories.ts` | 封装 4 张核心业务表的 CRUD、级联与容量裁剪 | Repository / Template Method |
| `PersistenceService` | `src/server/db/persistence-service.ts` | 组合多仓储、入库前校验结构不变量与事务合法性 | Facade |
| `SaveStatusTracker` | `src/app/saveStatus.ts` | 追踪本地多通道保存成败状态，异常时暴露重试与备份入口 | State Tracker |
| `AgentHarness` | `src/agent/harness/harness.ts` | 执行推理循环、步数熔断、中间件拦截与实时 Steering | Chain of Responsibility (Onion Middleware) |
| `LocalStorageNamespaceAdapter` | `src/shared/persistence.ts` | 浏览器存储隔离与无 DOM 内存降级 | Adapter |

---

## 8 界面设计与实现

系统采用**画布即主界面（Canvas-First）**工作台设计（`src/app/ui/`）：
- **工作区布局**：左侧导航与「最近画布」管理栏（支持新建去重、就地重命名、复制及级联删除）、中央无限缩放画布舞台（支持三级语义缩放 LOD 与流式虚影预览）、底部常驻统一指令栏（支持 `+` / `@` / `/` 菜单与元素拖入引用 Chip）、右侧可折叠三标签协作抽屉（AI 协作 / 执行历史 / 元素检查器）。
- **视觉与可访问性**：内置 8 套浅/深主题预设与跟随系统外观，支持无界专注模式（`Ctrl/Cmd+Shift+F`）及原地改动回执气泡（`ChangeReceipt`）。

---

## 9 主程序设计与实现

### 9.1 归因事务单写入口与双写持久化

所有用户手工编辑、Agent 工具改写与远端协同增量均封装为 `AttributedTransaction` 经 `CanvasStoreImpl.applyTransaction` 原子提交。持久化采用**本地同步缓存 + 服务端 SQLite 异步双写**策略：
- 首屏同步恢复 `localStorage` 并通过 `SaveStatusTracker` 实时呈现保存成败状态（写满配额时提示“重试/导出备份”并触发离开确认）；
- 挂载后通过 `fetchRemoteSessionsState` 与 `/api/db/sessions` 对账合并，画布与 `AgentSession` 事件防抖同步落库 SQLite，切换/清缓存后仍可在左侧画布列表恢复；
- 多 worker 并行 E2E 通过 `AGENTIC_DB_AUTO_HYDRATE=0` 隔离跨测试串扰。

### 9.2 同源服务端宿主（`src/server/index.ts` & `vite.config.ts`）

独立 Node 宿主（生产端口 `8787`）与 Vite 开发中间件（开发端口 `5173`）共享完全一致的 `/api/db/*`、`/api/settings/providers`、`/api/openai/*`、`/api/anthropic/*`、`/api/web-search` 与 `/ws/collab` 路由逻辑，实现开发与生产零行为偏差。

---

## 10 功能实现列表

| 序号 | 功能模块 | 具体实现能力 | 对应主要代码路径 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 画布建模与渲染 | 文本、6 种几何图形、图片、正交避让连线、Scene 容器、LOD 缩放与 SVG/PNG/JSON/`.repro.json` 导出 | `src/canvas/store.ts`、`src/canvas/renderer/`、`src/canvas/export.ts` | 已完成 |
| 2 | 多画布与保存可见性 | 最近画布新建/重命名/复制/删除、`SaveStatusTracker` 失败可见与重试备份 | `src/app/canvasSessions.ts`、`src/app/saveStatus.ts`、`src/app/App.tsx` | 已完成 |
| 3 | **智能体功能（核心）** | **多供应商 Runtime + Mock 兜底、`AgentHarness` 中间件与 Steering、16+ 结构化画布/场景工具、`dryRun` 批量删除保护、按 `episode` 撤回、6 类离线规则体检引擎、SQLite LLM 响应缓存** | `src/agent/`、`src/tools/`、`src/server/provider-proxy.ts` | 已完成 |
| 4 | 数据库持久化 | SQLite 5 张表、Schema 迁移、`BaseRepository` OOP 分层、`PersistenceService` 校验与 `/api/db/*` 双写同步 | `src/server/db/`、`src/server/persistence-api.ts`、`src/app/remotePersistence.ts` | 已完成 |
| 5 | 实时多人协同 | `/ws/collab` 房间中继、Kulkarni HLC 与 `(HLC, actorId)` LWW 收敛、断网降级 | `src/server/collab-relay.ts`、`src/canvas/collab/` | 已完成 |
| 6 | 部署与配置中心 | `Dockerfile` + `docker-compose.yml` 一键自包含启动、应用内 `0600` 供应商热配置 | `Dockerfile`、`docker-compose.yml`、`src/server/provider-config.ts` | 已完成 |

---

## 11 软件测试与优化

系统构建了四层自动化验证防线（具体以交付前最终门禁运行结果为准）：
1. **L1 静态检查与单元测试（Vitest）**：覆盖前端组件（`jsdom`）、服务端路由、SQLite 迁移与 OOP Repository CRUD/级联/事务回滚、`PersistenceService` 非法输入拦截、LLM 缓存命中与离线降级。
2. **L2 混沌属性测试（`fast-check`）**：随机生成混编创建/修改/连线/按轮次撤回与多副本乱序协同序列，验证结构不变量与 LWW 强最终收敛。
3. **L3 真机 Chromium E2E 功能追踪矩阵**：通过 `npm run test:matrix` 校验 **70/70（100.0%）** 功能点追踪映射（覆盖 F1~F9）。
4. **无头 AI 工作流评测（`npm run eval:mock`）**：基于真实 Store + ToolRegistry + Harness 运行 35 道确定性工作流用例（覆盖 W1~W6），实测 **35/35（Pass@1 = 100.0%，Pass^1 = 100.0%，平均综合得分 98.8，终态平均健康分 96.7/100，选区零误伤率 100.0%，单次 P95 耗时 4 ms）**。

---

## 12 软件部署与发布

项目提供标准容器化一键部署能力：
- 多阶段 [Dockerfile](../../Dockerfile) 基于 `node:24-alpine`，在构建阶段编译前端 `dist/` 与服务端 `build/server/` 并裁剪 devDependencies，运行阶段以非 root 用户 `node` 运行并内置 `/api/health` 健康探针。
- [docker-compose.yml](../../docker-compose.yml) 通过 `./.data:/app/.data` 持久化 SQLite 数据库（`agentic-canvas.db`）与热配置，执行 `docker compose up -d --build` 即可访问 `http://localhost:8787`；开启 `--profile local-llm` 可拉起本地 Ollama 容器，实现离线大模型自包含运行。

---

## 13 项目总结与经验分享

- **单写入口 + 归因事务流**：在人、AI 与远端协作者同时操作画布的场景下，统一事务模型极大简化了撤销、审计、协同收敛与数据库持久化的心智负担。
- **工程化与规格先行**：通过 OpenSpec 冻结接口边界与 `jj` 小步原子提交，使后期将本地 `localStorage` 平滑演进为服务端 SQLite + OOP 分层时，既有功能与上千条单元测试保持零回归，当前功能矩阵已覆盖 70 项。

---

## 14 课程回顾与拓展学习

通过完整经历“需求 → OpenSpec 规格与 UML 建模 → OOP 编码 → 多层测试 → Docker 容器化交付”生命周期，深入体会到**可测试性设计**与**安全边界前置**（如 `dryRun` 拦截、SSRF 校验、最小权限持久化）在 AI 原生软件工程中的决定性作用。后续可拓展向量数据库跨画布长期记忆与多模态实时语音协作。

---

## 15 参考文献

1. Martin Fowler. *Patterns of Enterprise Application Architecture*. Addison-Wesley, 2002.
2. Erich Gamma, Richard Helm, Ralph Johnson, John Vlissides. *Design Patterns: Elements of Reusable Object-Oriented Software*. Addison-Wesley, 1994.
3. Kulkarni, S. S., Demirbas, M., et al. *Logical Physical Clocks and Consistent Snapshots in Globally Distributed Databases*. SUNY Buffalo Tech Report, 2014.
4. Node.js Documentation: *SQLite (`node:sqlite`) & Web Streams API*.
5. Anthropic / OpenAI API Specifications: *Function Calling, Server-Sent Events & Structured Outputs*.

---

## 16 智能体设计专章

### 16.1 智能体类型与目标

本系统采用**大模型驱动型（开源 LLM + SQLite 缓存）与规则型（6 类离线规则引擎）相结合的混合智能体架构**：
- **大模型型**：支持接入 DeepSeek 等开源模型或本地 Ollama，将自然语言与上下文意图转化为结构化工具调用序列与版式生成方案，并通过 SQLite `llm_cache` 表实现请求级缓存命中复用。
- **规则型与离线兜底**：`inspect_canvas`（`src/tools/insights/rule-engine.ts`）包含孤立节点、重叠遮挡、层级环路、重复文案、空白图形与场景异常 **6 类独立规则决策分支**（超过纲要 `≥3` 种分支要求），配合 `MockAgentRuntime` 确保离线或无外部密钥环境下智能体仍可完整闭环演示。

### 16.2 环境-感知-决策-执行循环

```mermaid
flowchart LR
    Env["环境: CanvasStoreImpl + AttributedTransaction + 协同房间"]
    Perceive["感知: createContextSnapshot() + 预算裁剪 + @提及/选区注入"]
    Decide["决策: AgentHarness + 洋葱中间件 + AgentRuntime (含 SQLite llm_cache)"]
    Guard["安全门禁: guardSceneRouting + ToolRegistry 校验 + dryRun 批量删除拦截"]
    Act["执行: ToolRegistry.execute() -> AttributedTransaction 写回画布与 SQLite"]

    Env --> Perceive --> Decide --> Guard --> Act --> Env
```

### 16.3 知识表示与数据结构

- **画布世界状态**：`CanvasDocument`（包含 `elements` 映射与 `schemaVersion`）及只读冻结快照 `CanvasStoreSnapshot`。
- **增量因果与归因**：`AttributedTransaction`（`id`、`origin`、`actorId`、`episode`、`hlc`、`operations`、`reverts`）。
- **记忆与执行日志**：`AgentSessionEvent`（强类型 append-only 事件日志，支持按 `turn` 边界裁剪与 `compaction` 摘要压缩）。
- **缓存知识**：`LlmCacheEntry`（规范化请求 SHA-256 键、模型标识、响应负载与命中计数）。

### 16.4 算法/模型选型与缓存机制

- **上下文裁剪算法（`src/agent/context/build.ts`）**：按信息损失从低到高逐级压缩历史与旁路索引，始终无裁剪保留当前选区与用户通过 `@` 显式提及的节点。
- **确定性场景排版算法（`src/canvas/layout/`）**：将自然语言提取的结构化字段（思维导图、时间线、对比表）按固定几何约束生成无重叠坐标与正交连线。
- **SQLite 响应缓存（`src/server/provider-proxy.ts` + `LlmCacheRepository`）**：开启 `ENABLE_LLM_CACHE=1` 后，对 `/api/openai/*` 与 `/api/anthropic/*` 的 `POST` 请求计算 `protocol + target + body` 的 SHA-256 哈希；命中有效缓存时直接回放 JSON 或 SSE 流并附加 `X-Agentic-Cache: HIT` 响应头，未命中时流式透传并异步落库。

### 16.5 与 OO 系统的接口设计

智能体不直接操作 DOM 或底层存储，而是严格通过冻结的面向对象契约交互（序列图见 [UML-MODELING.md 第 3.1/3.2 节](UML-MODELING.md#3-uml-2x-顺序图sequence-diagrams)）：
- 感知侧：调用 `CanvasStore.getSnapshot()` 经 `createContextSnapshot` 读取不可变视图；
- 推理侧：通过 `AgentRuntime.runTurn(ConversationInput)` 获取标准化流式事件；
- 执行侧：通过 `ToolRegistry.dryRun` / `ToolRegistry.execute` 经 `ToolStorePort.apply` 提交 `AttributedTransaction`，再由 `AgentSession` 与 `PersistenceService` 落盘 SQLite。

### 16.6 性能评估

在纯 Node 组装真实 Store + ToolRegistry + Harness 的无头基线评测（`npm run eval:mock`）中：
- 覆盖 6 大工作流类别（生成、定点编辑、杂乱自愈、大规模记忆、错误恢复、协同与防注入）共 **35 道用例**；
- 实测 `Pass@1 = 100.0%`、`Pass^1 = 100.0%`、平均综合得分 **98.8**、终态平均健康分 **96.7 / 100**、选区零误伤率 **100.0%**、单次 P95 耗时 **4 ms**；
- 启用 `ENABLE_LLM_CACHE=1` 后，重复模型请求可跳过上游网络往返，直接从本地 SQLite 读取并回放响应（单测验证重复调用上游 `fetch` 次数保持为 1 且命中计数递增）。

### 16.7 伦理与风险

- **破坏性操作防护**：非预览模式下，`delete_elements` 通过 `dryRun` 预估实际删除总数（含场景子元素与级联连线）`>= 3` 时强制弹出原地红框确认卡片，防止误删大量用户成果。
- **提示词注入与内容隔离**：外部网页检索与本地 OCR 文本均显式标记为不可信资料，防间接提示词注入诱导删库（已在 W6-04 / W6-05 用例验证）。
- **密钥与网络安全**：服务端 SSRF 防护拦截私网/环回/云元数据地址；API Key 仅以 `0600` 权限保存于服务端 `.data/provider-config.json`，浏览器 `localStorage` 零明文留存。
