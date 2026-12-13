## MODIFIED Requirements

### Requirement: 服务端 SQLite 持久化与双宿主 API 一致性

独立 Node 服务端（`createAgenticServer`）与 Vite 开发/预览代理中间件必须（MUST）基于 SQLite（默认 `.data/agentic-canvas.db`，支持 `AGENTIC_DB_PATH` 覆盖）提供一致的面向对象持久化接口，包括 `/api/db/health`（`GET`，返回表计数、SQLite 引擎诊断、缓存命中率统计与按会话关联明细）、`/api/db/sessions`（`GET` / `PUT` / `DELETE`）、`/api/db/sessions/:id`（`PUT` / `DELETE`）、`/api/db/agent-sessions/:canvasId`（`GET` / `PUT` / `DELETE`）、`/api/db/cache/stats`（`GET`）、`/api/db/cache/config`（`PUT`）、`/api/db/cache/purge`（`POST`）与 `/api/db/cache`（`DELETE`）；所有写入画布文档必须（MUST）校验结构合法性，非法请求返回 HTTP 400 且不得（MUST NOT）破坏数据库已有事务一致性。

#### Scenario: 画布会话与归因事务落库及级联清理

- **WHEN** 客户端通过 `PUT /api/db/sessions` 保存包含多个画布会话、画布文档与归因事务的数据后重新请求 `GET /api/db/sessions` 与 `GET /api/db/health`，随后调用 `DELETE /api/db/sessions/:id` 或 `DELETE /api/db/sessions`
- **THEN** 重新查询返回完整一致的会话、文档、活跃画布标识、事务列表与会话级聚合统计；删除指定或全部会话后，其关联的 `canvas_transactions` 与 `agent_session_events` 记录级联清除

#### Scenario: 写入非法画布文档被持久化边界拒绝

- **WHEN** 客户端向 `PUT /api/db/sessions/:id` 提交缺失或破坏结构不变量的画布文档
- **THEN** 服务端返回 HTTP 400 并附带明确中文错误信息，数据库已有画布与事务记录保持不变

### Requirement: 可控 LLM 代理响应缓存

当启用 LLM 缓存（通过运行时配置 `PUT /api/db/cache/config`、`ENABLE_LLM_CACHE=1` 或非测试环境默认开启）时，模型代理接口（`/api/openai/*`、`/api/anthropic/*`）必须（MUST）校验上游 JSON 或 SSE 流响应的完整性后将其持久化至 SQLite `llm_cache` 表（断流或含流内错误帧的响应不得落库），在收到相同上游协议、目标路径与请求体时命中缓存并返回响应头 `X-Agentic-Cache: HIT` 及命中次数与耗时指标（未命中时返回 `MISS`），且必须（MUST）支持通过 `PUT /api/db/cache/config` 热切换开关、`POST /api/db/cache/purge` 清理过期条目、`DELETE /api/db/cache` 清空缓存与 `GET /api/db/cache/stats` 查询命中统计。

#### Scenario: 重复模型请求命中 SQLite 缓存并可观测

- **WHEN** 在启用 LLM 缓存条件下连续两次向 `/api/openai/chat/completions` 发送完全相同的对话请求
- **THEN** 首次完整响应转发上游并标记 `X-Agentic-Cache: MISS`，第二次请求直接命中 SQLite 缓存、标记 `X-Agentic-Cache: HIT` 且不再触发重复上游请求，缓存统计命中次数加 1

#### Scenario: 中途断流或包含错误帧的 SSE 响应不污染缓存

- **WHEN** 在启用 LLM 缓存条件下上游返回 `200 text/event-stream` 但流内包含错误事件或未闭合即中断
- **THEN** 代理原样透传响应但不将该残缺响应写入 `llm_cache`，后续重试请求仍正常访问上游

## ADDED Requirements

### Requirement: 第三方 OpenAI 兼容网关环境变量与 DeepSeek 原生搜索密钥隔离

当服务端通过环境变量配置第三方 OpenAI 兼容网关（`OPENAI_BASE_URL` 非 `deepseek.com` 域名）时，`ProviderConfigStore.getWebSearchOptions()` 与公开设置视图不得（MUST NOT）隐式将该第三方 `OPENAI_API_KEY` 复用至 DeepSeek 原生联网搜索端点，而必须（MUST）回退至内置免密钥自动搜索引擎链（`engine: 'auto'`）。

#### Scenario: 第三方网关密钥不会泄露至 DeepSeek 搜索端点

- **WHEN** 环境变量配置了第三方 `OPENAI_BASE_URL`（如兼容网关）与 `OPENAI_API_KEY` 且未单独配置 `WEB_SEARCH_API_KEY`
- **THEN** `getWebSearchOptions()` 返回 `engine: 'auto'` 且不携带该第三方 `apiKey`，设置公开视图保持自动搜索引擎模式
