## ADDED Requirements

### Requirement: 服务端 SQLite 持久化与双宿主 API 一致性

独立 Node 服务端（`createAgenticServer`）与 Vite 开发/预览代理中间件必须（MUST）基于 SQLite（默认 `.data/agentic-canvas.db`，支持 `AGENTIC_DB_PATH` 覆盖）提供一致的持久化接口，包括 `/api/db/health`（`GET`）、`/api/db/sessions`（`GET` / `PUT`）、`/api/db/sessions/:id`（`PUT` / `DELETE`）、`/api/db/agent-sessions/:canvasId`（`GET` / `PUT` / `DELETE`）与 `/api/db/cache/stats`（`GET`）/ `/api/db/cache`（`DELETE`）；所有写入画布文档必须（MUST）校验结构合法性，非法请求返回 HTTP 400 且不得（MUST NOT）破坏数据库已有事务一致性。

#### Scenario: 画布会话与归因事务落库及级联清理

- **WHEN** 客户端通过 `PUT /api/db/sessions` 保存包含多个画布会话、画布文档与归因事务的数据后重新请求 `GET /api/db/sessions`，随后调用 `DELETE /api/db/sessions/:id`
- **THEN** 重新查询返回完整一致的会话、文档、活跃画布标识与事务列表；删除指定会话后，其关联的 `canvas_transactions` 与 `agent_session_events` 记录级联清除

#### Scenario: 写入非法画布文档被持久化边界拒绝

- **WHEN** 客户端向 `PUT /api/db/sessions/:id` 提交缺失或破坏结构不变量的画布文档
- **THEN** 服务端返回 HTTP 400 并附带明确中文错误信息，数据库已有画布与事务记录保持不变

### Requirement: 可控 LLM 代理响应缓存

当启用 `ENABLE_LLM_CACHE=1` 时，模型代理接口（`/api/openai/*`、`/api/anthropic/*`）必须（MUST）将可缓存的模型响应持久化至 SQLite `llm_cache` 表，在收到相同上游协议、模型与规范化请求体时命中缓存并返回响应头 `X-Agentic-Cache: HIT`（未命中时返回 `MISS`），且必须（MUST）支持通过 `DELETE /api/db/cache` 清空缓存与 `GET /api/db/cache/stats` 查询命中统计。

#### Scenario: 重复模型请求命中 SQLite 缓存并可观测

- **WHEN** 在开启 `ENABLE_LLM_CACHE=1` 条件下连续两次向 `/api/openai/chat/completions` 发送完全相同的对话请求
- **THEN** 首次请求转发上游并标记 `X-Agentic-Cache: MISS`，第二次请求直接命中 SQLite 缓存、标记 `X-Agentic-Cache: HIT` 且不再触发重复上游请求，缓存统计命中次数加 1
