## ADDED Requirements

### Requirement: 免密钥多引擎回退与反爬假结果校验
系统在未配置商业搜索 API Key 或 `engine` 为 `auto` 时，SHALL 支持百度网页（`baidu`）、搜狗网页（`sogou`）、DuckDuckGo（`duckduckgo`）与 Bing（`bing`）四级免密钥回退链（`baidu → sogou → duckduckgo → bing`）；对免密钥网页抓取结果 SHALL 执行查询词项相关性校验，拒绝将搜索引擎返回的反爬无关页面当作有效搜索结果返回给模型。

#### Scenario: 默认自动模式优先通过百度网页返回真实来源
- **WHEN** 服务端未配置带密钥搜索引擎，且用户以 `engine: 'auto'` 发起多词查询（如「英雄联盟 S16 2026 赛程」）
- **THEN** 服务端优先请求百度网页解析自然结果的真实目标 URL（`mu`）、标题与摘要，过滤广告与百度站内占位链接，并返回相关来源列表

#### Scenario: 百度不可用时自动回退至搜狗网页
- **WHEN** 百度网页返回安全验证页或非 2xx 错误，且搜狗网页返回包含查询相关结果的自然列表
- **THEN** 服务端自动跳过百度并记录短暂冷却，回退至搜狗网页返回有效来源且 `provider` 为 `sogou`

#### Scenario: Bing 返回反爬无关页面时拒收并报错或继续回退
- **WHEN** 对多词查询（如「英雄联盟 S16 2026 赛程」或「iPhone 17 Pro 价格 参数」）发起 Bing 网页抓取，且上游返回 HTTP 200 但全部条目均为与查询词无关的反爬假页面
- **THEN** `runBingSearch` 判定相关性校验失败并抛出明确错误，不将无关页面作为成功检索结果返回给调用方

#### Scenario: 已配置带密钥主引擎仍保持最高优先级
- **WHEN** `engine: 'auto'` 同时携带有效的带密钥 `primaryEngine`（如 Tavily / Brave / DeepSeek）
- **THEN** 服务端先尝试 `primaryEngine`，仅在其失败时才依次进入 `baidu → sogou → duckduckgo → bing` 免密钥回退链
