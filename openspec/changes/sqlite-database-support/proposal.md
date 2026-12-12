# Change: 服务端 SQLite 持久化、OOP 数据访问层与 LLM 响应缓存

## Why

当前画布文档、多画布会话列表、归因事务历史与 Agent 会话记忆全部保存在浏览器 `localStorage` 中，存在跨端口/跨浏览器不互通、受限于浏览器存储配额、无服务端关系型数据库持久化以及无 LLM 请求缓存的问题，同时也不满足《软件工程》课程大作业对真实数据库持久化、面向对象分层建模及大模型带缓存的技术底线要求。

## What Changes

- **SQLite 数据库与迁移管理**：基于 Node 内置 `node:sqlite`（`DatabaseSync`）实现 `SqliteDatabaseManager`，支持 WAL 模式、外键级联与幂等 `schema_migrations`；默认落盘 `.data/agentic-canvas.db`，支持通过 `AGENTIC_DB_PATH` 覆盖（如 `:memory:` 或 E2E 隔离库）。
- **OOP Repository 与领域服务层**：在 `src/server/db/` 定义抽象基类 `BaseRepository` 及 `CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository`，通过 `PersistenceService` 封装结构不变量校验与事务一致性写入。
- **双宿主持久化与缓存 API**：新增 `/api/db/health`、`/api/db/sessions`（含单画布 CRUD）、`/api/db/agent-sessions/:canvasId` 与 `/api/db/cache/*`，在独立 Node 宿主（`src/server/index.ts`）与 Vite 开发/预览中间件（`vite.config.ts`）保持完全一致。
- **前端渐进双写同步与降级**：保留 `localStorage` 同步读取与损坏恢复体验，并在连接服务端数据库时自动完成空库恢复、本地迁移及防抖同步写入；离线或无服务端环境下自动降级，不影响现有单测与 E2E。
- **可控 LLM 响应缓存**：支持将模型代理的请求/响应（含非流式 JSON 与可选流式 SSE 回放）缓存到 `llm_cache` 表，通过 `ENABLE_LLM_CACHE` 开关与 `X-Agentic-Cache` 响应头提供可观测性。

## Non-goals

- 不改动 `src/shared/` 冻结的协作与工具协议接口签名。
- 本次变更不引入外部数据库服务进程（如独立 MySQL/PostgreSQL 实例）或重型 ORM 框架，聚焦轻量化、零额外原生编译依赖的内置 SQLite 方案。
