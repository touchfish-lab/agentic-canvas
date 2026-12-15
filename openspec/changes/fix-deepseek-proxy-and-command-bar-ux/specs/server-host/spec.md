## ADDED Requirements

### Requirement: 同源代理规范上游编码与转发头
服务端同源 AI 代理在转发浏览器请求至上游供应商接口时，SHALL 移除 `host`、`connection`、`content-length` 等本地转发头，并将 `accept-encoding` 规范为 `identity`，防止上游返回 Node 无法自动解压的 `zstd` 响应流导致 SSE 解析中断。

#### Scenario: 浏览器携带 zstd 编码头请求 SSE
- **WHEN** 浏览器请求 `/api/openai/chat/completions` 且请求头包含 `accept-encoding: gzip, deflate, br, zstd` 与 `host: localhost:5173`
- **THEN** 代理向上游发送的请求头中 `accept-encoding` 为 `identity`，且不包含浏览器原始 `host`、`connection` 与 `content-length` 头
