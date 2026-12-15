## ADDED Requirements

### Requirement: Magpie 网关 MCP 联网搜索适配
服务端搜索代理 SHALL 支持 `magpie` 搜索引擎，通过同源服务端向配置的 Magpie 网关 `/mcp/magpie/web-search` 端点发送 MCP JSON-RPC `tools/call`（`web_search`）请求，并将返回结果归一化为带来源 URL、标题与摘要的 `WebSearchResult`。

#### Scenario: 地址归一化与本机免密检索
- **WHEN** 服务端使用 `engine: 'magpie'` 且 `baseURL` 为 `http://127.0.0.1:3425/v1`、未配置密钥执行检索
- **THEN** 请求发送至 `http://127.0.0.1:3425/mcp/magpie/web-search`，不附带空 `Authorization` 头，并将编号结果归一化为 `sources` 与 `answer`

#### Scenario: 远程网关携带 Bearer 密钥与 SSE 响应
- **WHEN** 服务端使用 `engine: 'magpie'` 且提供网关密钥、上游返回 `text/event-stream` 格式的 JSON-RPC 结果
- **THEN** 请求携带 `Authorization: Bearer <key>`，并正确提取 SSE 数据帧中的搜索来源

#### Scenario: Magpie 返回工具错误或空结果
- **WHEN** Magpie 网关返回 JSON-RPC `error` 或 `result.isError: true` 或无有效来源 URL
- **THEN** 服务端抛出可读错误信息，在 `auto` 模式下继续回退到后续引擎
