# Design: SQLite 数据库支持与 OOP 分层设计

## 1. 引擎与路径隔离

- 采用 Node 内置 `node:sqlite`（`DatabaseSync`），零额外第三方原生编译依赖。
- 打开连接时统一执行 `PRAGMA journal_mode = WAL;`、`PRAGMA synchronous = NORMAL;`、`PRAGMA foreign_keys = ON;`、`PRAGMA busy_timeout = 5000;`。
- 路径解析顺序：显式构造函数参数 `dbPath` > `env.AGENTIC_DB_PATH` > `.data/agentic-canvas.db`；当路径为 `:memory:` 时跳过目录创建。

## 2. 表结构设计（Schema v1）

- `schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)`
- `canvas_sessions(id TEXT PRIMARY KEY, title TEXT NOT NULL, document_json TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
- `canvas_transactions(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES canvas_sessions(id) ON DELETE CASCADE, seq INTEGER NOT NULL, origin TEXT NOT NULL, actor_id TEXT NOT NULL, episode TEXT, hlc TEXT, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL)`
- `agent_session_events(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES canvas_sessions(id) ON DELETE CASCADE, turn_id TEXT NOT NULL, kind TEXT NOT NULL, seq INTEGER NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL)`
- `llm_cache(cache_key TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, request_hash TEXT NOT NULL, response_json TEXT NOT NULL, hit_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, expires_at INTEGER)`

## 3. OOP 架构边界

- `SqliteDatabaseManager`：连接、迁移、事务包装 `runInTransaction(fn)`、关闭 `close()`。
- `BaseRepository<TEntity, TKey>`：抽象基类，持有 `DatabaseSync` 与表访问辅助方法。
- 具体 Repository：`CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository`。
- `PersistenceService`：对外业务门面，负责写入前的文档结构校验（`checkStructureInvariants`）、事务列表上限裁剪（`MAX_SESSION_TRANSACTIONS = 200`）与 Agent 事件上限裁剪（`MAX_EVENTS = 1000`）。

## 4. 前后端同步与向后兼容

- 浏览器启动仍先同步读取 `localStorage`，确保首屏无白屏与 E2E 损坏数据告警测试完全兼容。
- 挂载后异步拉取 `/api/db/sessions`：
  - 若 `localStorage` 为空或仅是初次自动生成的空画布（未产生实际元素与事务），且 SQLite 已有历史画布，则使用 SQLite 数据恢复画布与 Agent 会话事件；
  - 若 `localStorage` 已有有效画布（含本地已有数据或 E2E 预置数据）而 SQLite 尚无对应记录，则向 SQLite 同步迁移。
- 运行中每次会话变更或 Agent 事件落盘均执行本地写入 + 防抖远程 `PUT /api/db/...`；网络失败静默降级，不阻塞创作流程。

## 评审修订（#237）
数据库 v2 在事务内迁移两张历史表，按画布与记录 ID 联合唯一，副本不会抢走源记录。浏览器自动同步用 merge 模式，跳过已更新的快照，单独删除明确指定的会话。启动读取完成触发 React 同步，包含等待期间的编辑。原有整组替换接口保留。
