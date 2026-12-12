# server-host Specification

## Purpose

定义独立 Node 生产服务端宿主契约：约束 `createAgenticServer` 全量同源 `/api/*` 代理路由与同端口 `/ws/collab` 协同中继挂载、前端静态构建产物安全托管与目录越界防护，以及协同客户端自定义 WebSocket 地址解析。

## Requirements

### Requirement: 独立服务端全量 API 路由一致性

独立 Node 服务端入口 `createAgenticServer` 必须（MUST）挂载与 Vite 开发代理一致的全部同源 `/api/*` 路由，包括 `/api/health`、`/api/openai/*`、`/api/anthropic/*`、`/api/web-search`、`/api/image`、`/api/image-gen`、`/api/generated/*`、`/api/environment-image` 与 `/api/vision`，并在同一 HTTP 端口处理 `/ws/collab` WebSocket 升级请求。

#### Scenario: 独立服务端路由可用性与参数校验

- **WHEN** 客户端向 `createAgenticServer` 请求 `/api/image`（缺失 `url` 参数）、`/api/image-gen`（未配置 ComfyUI）、`/api/vision`（未配置视觉模型）或 `/api/generated/<id>.png`
- **THEN** 服务端按各接口约定返回对应状态码与 JSON 错误或合法生成图二进制流，且不会因未捕获异常终止进程

### Requirement: 生产静态资源安全托管与协同地址配置

`createAgenticServer` 必须（MUST）支持通过可选 `staticDir` 参数托管前端构建产物、按扩展名返回正确 MIME 类型及单页应用首页回退，并必须（MUST）拦截任何目录穿越路径；协同客户端 `CanvasCollabClient` 在配置了非空 `VITE_COLLAB_WS_URL` 时必须（MUST）优先连接该 WebSocket 地址，未配置时回退至同源 `/ws/collab`。

#### Scenario: 静态资源读取与目录越界防护

- **WHEN** 服务端启用 `staticDir` 托管并收到首页、静态脚本、无扩展名路径以及包含 `..` 穿越片段的请求
- **THEN** 首页与静态资源返回 HTTP 200 及对应 `content-type`，未知无扩展名路径回退返回 `index.html`，目录穿越请求返回 403 且不会读取越界文件

#### Scenario: 自定义协同 WebSocket 地址优先解析

- **WHEN** 环境配置提供非空 `VITE_COLLAB_WS_URL` 或显式传入 `wsUrl`
- **THEN** `CanvasCollabClient` 优先按显式参数与 `VITE_COLLAB_WS_URL` 建立协同连接，未配置时自动推导当前主机同源 `/ws/collab`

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

### Requirement: 同源图片代理对 3xx 畸形重定向与二次跳转 SSRF 须具备完整防护与验证
`src/server/image-proxy.ts` 在处理 `3xx` 重定向响应时 MUST 捕获畸形 `Location` URL 解析异常并返回 HTTP `502` JSON 错误（附带 `x-content-type-options: nosniff`），且每跳重定向目标均 MUST 重新通过公网 SSRF 校验；配套离线单元测试须覆盖上述防护及上游异常、超长声明与空响应体分支，使 `src/server/image-proxy.ts` 分支覆盖率不低于 `95%`。

#### Scenario: 上游返回畸形 Location 重定向头
- **WHEN** `handleImageProxy` 抓取公网图片收到 `302` 响应且 `Location` 为非法 URL（无法被 `new URL` 解析）
- **THEN** 返回 HTTP `502` JSON 响应并携带 `x-content-type-options: nosniff`，不抛出未捕获异常

#### Scenario: 上游 302 重定向到私网地址被 SSRF 拦截
- **WHEN** `handleImageProxy` 抓取公网图片收到 `302` 且 `Location` 指向 `http://127.0.0.1/secret.png`
- **THEN** 在下一跳发起 `fetch` 前被安全校验拒绝并返回 HTTP `400`

### Requirement: 协同中继与 WebSocket 编解码器协议边界须具备高覆盖率单元验证
`src/server/collab-relay.ts` 与 `src/server/ws-codec.ts` 的握手异常、控制帧（`PING`/`PONG`/`CLOSE`）、分片超限与孤立续帧、非法消息、切房离开、显式同步请求与套接字异常清理路径 MUST 由离线确定性单元测试覆盖，使 `collab-relay.ts` 分支覆盖率不低于 `90%`、`ws-codec.ts` 分支覆盖率不低于 `93%`（全部可达分支 `100%`）。

#### Scenario: 畸形帧或缺失握手键时安全断开并回收房间状态
- **WHEN** 客户端发起缺失 `Sec-WebSocket-Key` 的升级请求，或在已连接状态下发送超限/孤立续帧或触发套接字写入异常
- **THEN** 服务端返回 `400` 或发送关闭帧并执行连接清理，房间在线成员与房间计数保持一致无泄漏
