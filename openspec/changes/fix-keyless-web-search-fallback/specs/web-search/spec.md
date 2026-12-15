## ADDED Requirements

### Requirement: 免密钥多引擎回退与反爬假结果校验
系统在未配置商业搜索 API Key 或 `engine` 为 `auto` 时，SHALL 支持 Exa 公开 MCP（`exa-mcp`）、百度网页（`baidu`）、搜狗网页（`sogou`）、DuckDuckGo（`duckduckgo`）与 Bing（`bing`）五级免密钥回退链（`exa-mcp → baidu → sogou → duckduckgo → bing`）；对免密钥 HTML 网页抓取结果 SHALL 执行查询词项相关性校验，拒绝将搜索引擎返回的反爬无关页面当作有效搜索结果返回给模型。

#### Scenario: 默认自动模式优先通过 Exa 公开 MCP 返回结构化来源与高亮摘要
- **WHEN** 服务端未配置带密钥搜索引擎，且用户以 `engine: 'auto'` 发起检索（如「英雄联盟 S16 2026 赛程」）
- **THEN** 服务端优先向 `https://mcp.exa.ai/mcp` 发送 `web_search_exa` JSON-RPC 请求，解析 SSE 或 JSON 响应中的 Title / URL / Published / Highlights 并返回有效来源列表

#### Scenario: Exa 公开 MCP 限流或不可达时自动回退至百度与搜狗网页
- **WHEN** `exa-mcp` 返回 HTTP 429、超时或错误响应，且百度网页返回自然结果（或百度触发安全验证后由搜狗网页返回自然结果）
- **THEN** 服务端将失败引擎置入短暂冷却并按 `baidu → sogou` 顺序无缝回退，过滤广告与站内占位链接后返回真实目标 URL 与摘要

#### Scenario: Bing 返回反爬无关页面时拒收并报错或继续回退
- **WHEN** 对多词查询（如「英雄联盟 S16 2026 赛程」或「iPhone 17 Pro 价格 参数」）发起 Bing 网页抓取，且上游返回 HTTP 200 但全部条目均为与查询词无关的反爬假页面
- **THEN** `runBingSearch` 判定相关性校验失败并抛出明确错误，不将无关页面作为成功检索结果返回给调用方

#### Scenario: 已配置带密钥主引擎仍保持最高优先级
- **WHEN** `engine: 'auto'` 同时携带有效的带密钥 `primaryEngine`（如 Tavily / Brave / DeepSeek）
- **THEN** 服务端先尝试 `primaryEngine`，仅在其失败时才依次进入 `exa-mcp → baidu → sogou → duckduckgo → bing` 免密钥回退链
