# Design: 软件工程课程设计全维度优化加固设计

## Context

当前 `main` 已具备 `SqliteDatabaseManager`、`BaseRepository`、`PersistenceService` 与双宿主 API 骨架，但在面向对象纯度、流式 LLM 缓存可观测性、冷启动跨浏览器恢复、工作台「存储」子页可视化以及 Docker 非 root 权限边界上仍需闭环打磨，以满足《软件工程》课程设计五大评分项（面向对象 25%、数据库+UI 15%、智能体+性能 30%、测试+部署+文档 20%、路演+问答 10%）的高标准验收。

## Goals / Non-Goals

- **Goals**:
  1. 在不改动 `src/shared/` 冻结契约与外部函数调用签名的前提下，将服务端路由/缓存控制器、工具注册表及离线规则体检引擎全面面向对象类化。
  2. 通过 SQLite Migration v3 与多表关联聚合查询提供完整数据库诊断、过期缓存清理与运行时缓存热开关，且在非测试环境默认开启流式 SSE 安全缓存。
  3. 修复第三方 OpenAI 兼容网关下的联网搜索密钥跨源回退 401 问题。
  4. 修复清空本地缓存冷启动时的远端画布自动上屏恢复，并在「设置 → 存储」提供与 8 套主题完全融合的可视化监控与管理面板。
  5. 消除 Docker 容器 `USER node` 挂载权限与网桥热配置 `403` 隐患，同步全套课程文档、内嵌 UML 图表与 12 页 PPTX。
- **Non-Goals**:
  - 不修改 `src/shared/` 下的任何公共类型文件；
  - 不改变 Playwright E2E 默认的 `AGENTIC_DB_AUTO_HYDRATE=0` 与测试态无缓存隔离语义。

## Decisions

### 1. 面向对象策略与控制器封装

- **`src/tools/` 策略模式与注册表类化**：定义 `CanvasInspectionRule` 接口，将孤立节点、重复文案、层级/流向混乱、重叠遮挡、空白图形 5 类规则封装为独立策略类，由 `CanvasRuleEngine` 统一编排；`DefaultToolRegistry`、`EpisodeTempIdMapper`、`InMemoryToolStore` 封装各自内部状态并保留原有工厂函数做向后兼容委托。
- **`src/server/` 控制器与协调器类化**：`PersistenceApiController` 封装 `/api/db/*` 路由分发；`LlmCacheCoordinator` 独立管理请求哈希、SSE 完整性判定、分帧流式回放与命中统计；`ProviderProxyController` 负责上游转发并与 `LlmCacheCoordinator` 组合协作。

### 2. SQLite Schema v3 与运行时缓存开关

- 新增 Migration v3：
  - `CREATE INDEX IF NOT EXISTS idx_llm_cache_created_at ON llm_cache(created_at DESC)`；
  - `CREATE INDEX IF NOT EXISTS idx_llm_cache_expires_at ON llm_cache(expires_at)`；
  - `CREATE TABLE IF NOT EXISTS runtime_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL)`。
- `PersistenceService` 通过 `RuntimeSettingsRepository` 持久化 `llm_cache_enabled`、`llm_cache_req_hits`、`llm_cache_req_misses`：
  - 默认值判定：若 `runtime_settings` 已有显式配置则优先采用；否则读取 `ENABLE_LLM_CACHE`（`'1'` 开启，`'0'` 关闭）；若环境变量未显式指定，在非测试环境（`VITEST !== 'true' && NODE_ENV !== 'test'`）默认启用。
  - Playwright `webServer.env` 显式注入 `ENABLE_LLM_CACHE: '0'`，保证 E2E 错误重试用例每次真实穿透代理。

### 3. SSE 流式缓存完整性守卫

- 仅当上游返回 HTTP 200 且响应体通过完整性校验时才写入 `llm_cache`：
  - `application/json`：合法 JSON 且不含顶层 `error` 字段；
  - `text/event-stream`：非空文本，不含错误事件帧（如 `"type":"error"` 或顶层 `"error":`），且包含正常结束标志（`data: [DONE]`、非空 `"finish_reason"`、`message_stop`，或非错误纯文本测试事件帧）。
- 命中缓存回放时按 `\n\n` 事件块切分构造 `ReadableStream<Uint8Array>`，同时附带 `X-Agentic-Cache: HIT`、`X-Agentic-Cache-Hits`、`X-Agentic-Upstream-Ms`、`X-Agentic-Cache-Saved-Ms`。

### 4. 冷启动恢复与「设置 → 存储」面板

- 当 `shouldAutoHydrateRemoteSessions(remoteState)` 为 `true` 且浏览器本地无历史画布、当前内存画布仍为未编辑的默认空白草稿时，直接以远端 SQLite 会话集合替换空白草稿并激活 `remoteState.activeId`，恢复文档、事务栈与 Agent 对话历史。
- 在 `SettingsDrawer` 的 `data`（「存储」）标签页顶部嵌入 `DatabaseStorageSection`，复用 `.provider-config-card` 视觉语言与 `--ac-*` 主题变量，严禁在可见文案或属性中暴露内部元素 ID、会话 UUID 或主题代号。
