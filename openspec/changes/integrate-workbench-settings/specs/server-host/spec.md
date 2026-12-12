## MODIFIED Requirements

### Requirement: 服务端供应商配置管理与热生效接口

独立 Node 服务端（`createAgenticServer`）与 Vite 开发/预览代理中间件必须（MUST）提供一致的 `/api/settings/providers`（`GET` / `PUT`）与 `/api/settings/providers/test`（`POST`）接口，支持将模型供应商配置以 `0600` 权限原子落盘至 `.data/provider-config.json` 并实时热更新 `/api/openai/*`、`/api/anthropic/*`、`/api/web-search`、`/api/vision` 与 `/api/embeddings` 代理目标与密钥；`GET` 响应必须（MUST）仅返回脱敏后的密钥掩码而绝不泄露明文 API Key，`PUT` 写入必须（MUST）默认仅允许本机回环地址访问。

#### Scenario: 本机保存配置后脱敏查询并立即热生效

- **WHEN** 本机客户端通过 `PUT /api/settings/providers` 保存 DeepSeek 预设、`baseURL`、`model` 与 `apiKey`，随后请求 `GET /api/settings/providers` 并发起 `/api/openai/chat/completions` 代理调用
- **THEN** `GET` 返回 `hasApiKey: true`、脱敏掩码且响应体不包含明文密钥，同时 `/api/openai/chat/completions` 立即使用新保存的 `baseURL` 与 `Bearer` 密钥转发上游，无需重启服务端进程

#### Scenario: 非本机来源写入配置被安全拦截

- **WHEN** 非回环远端地址向 `PUT /api/settings/providers` 发起修改配置请求（且未显式开启 `ALLOW_REMOTE_PROVIDER_CONFIG=1`）
- **THEN** 服务端返回 HTTP 403 且不修改磁盘与内存中的供应商配置

#### Scenario: 上游连通性测试返回延迟与可读诊断

- **WHEN** 客户端向 `POST /api/settings/providers/test` 提交草稿供应商参数或复用已存密钥发起连通性探测
- **THEN** 服务端代发最小上游探测请求，成功时返回 `ok: true` 与 `latencyMs`，鉴权失败/模型不存在/网络异常时返回 `ok: false` 与明确中文错误原因

#### Scenario: 多档案与独立搜索设置
- **WHEN** 用户保存多个服务商并设置搜索引擎，随后切换或删除单一服务商
- **THEN** 两种宿主均保留其他档案和搜索开关，通过 models 和 search-test 接口分别拉取模型和测试搜索
