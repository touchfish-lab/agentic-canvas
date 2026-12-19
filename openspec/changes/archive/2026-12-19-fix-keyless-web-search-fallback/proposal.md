## Why

#299 · 当前用户未单独配置商业搜索引擎 API Key 时，`/api/web-search` 默认走 `engine: 'auto'` 免密钥回退链（DuckDuckGo → Bing）。实际运行中两条路径均失效：
1. DuckDuckGo (`html.duckduckgo.com`) 面对服务端 `fetch` 请求会立即返回 HTTP 202 人机校验并进入冷却；
2. Bing (`www.bing.com` / `cn.bing.com`) 对非浏览器指纹不会返回 403 或空结果，而是返回 HTTP 200 的反爬“投毒”假结果（例如检索「英雄联盟 S16 2026 赛程」返回 2002 年电影《英雄》或无关企业主页，检索「iPhone 17 Pro 价格 参数」返回某阀门公司）；
3. 现有实现仅检查 `sources.length === 0`，导致反爬假结果被误判为“成功”直接喂给模型，使 Agent 多轮检索却只看到无关页面；同时设置页的连通测试仅用单个热词 `OpenAI`，无法暴露 Bing 反爬假结果问题。

参考主流开源 Agent（如 `omp` / `oh-my-pi`、`OpenCode`）的架构实践：与其针对搜索页做脆弱的反爬对抗，不如优先接入官方公开免密钥 AI 搜索接口（如 Exa 公开 MCP 端点 `https://mcp.exa.ai/mcp`），并在限流或网络受限时按高质量网页源顺序回退。

## What Changes

- 在服务端 `src/server/web-search.ts` 新增 3 个免密钥检索源：
  - `exa-mcp`（Exa 免费检索）：调用 Exa 官方公开免密钥 MCP JSON-RPC 端点（`https://mcp.exa.ai/mcp`，工具 `web_search_exa`），直接返回带正文高亮摘要与发布时间的结构化结果，免 HTML 抓取、无反爬冲突；
  - `baidu`（百度网页）与 `sogou`（搜狗网页）：作为国内直连与限流回退层，解析自然结果并过滤广告、站内占位链接与安全验证页。
- 引入查询相关性守卫 `hasRelevantSearchResults(query, sources)`，当免密钥网页引擎对多词查询返回与查询词显著无关的反爬假结果时拒收结果、记录短暂冷却并继续尝试下一回退引擎。
- 调整 `engine: 'auto'` 的免密钥回退顺序为 `exa-mcp` → `baidu` → `sogou` → `duckduckgo` → `bing`（若存在带密钥的隐式 `primaryEngine`，仍优先尝试带密钥引擎）。
- 改进 `provider-config.ts` 中 `testWebSearch` 的默认探测 query，使用多词查询避免被搜索引擎热词缓存掩盖反爬投毒；在服务端配置与设置面板 UI 中注册并展示 `exa-mcp` / `baidu` / `sogou` 选项与更新后的自动回退文案。

## Capabilities

### Modified Capabilities
- web-search: 新增 Exa 公开 MCP / 百度 / 搜狗免密钥检索源、查询相关性反爬守卫与 `exa-mcp → baidu → sogou → duckduckgo → bing` 自动回退顺序
- workbench-settings: 注册 Exa 免费检索 / 百度网页 / 搜狗网页免密钥预设、更新自动模式提示文案与多词连通性探测

## Impact

- 涉及文件：`src/server/web-search.ts`、`src/server/provider-config.ts`、`src/app/providerSettings.ts`、`src/app/ui/WebSearchSettingsSection.tsx` 及对应服务端/前端单测。
- 不修改 `src/shared/` 公共类型，不新增第三方 npm 依赖（复用已有 `cheerio`），不改动既有带密钥引擎（Tavily / Brave / Exa / DeepSeek / Anthropic / SearXNG）的协议契约。
