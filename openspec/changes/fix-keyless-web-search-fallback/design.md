## Context

在无商业搜索 API Key 的默认部署场景下，Agent 调用 `web_search` / `research_web` 依赖服务端 `/api/web-search` 的 `engine: 'auto'` 免密钥回退链。由于 DuckDuckGo 对非交互式 HTTP 客户端普遍返回 202 校验，而 Bing 对无浏览器 TLS 指纹的请求返回 HTTP 200 的反爬无关页面（假结果），导致免密钥搜索完全不可用且不会触发错误回退。

主流开源 Coding Agent（如 `oh-my-pi` / `omp`、`OpenCode`）采用公开免密钥 AI 搜索端点（Exa 公开 MCP 端点 `https://mcp.exa.ai/mcp`）作为免密钥主力，而非绕过搜索引擎人机校验。

## Goals / Non-Goals

**Goals:**
- 新增 Exa 公开免密钥 MCP 检索器（`exa-mcp`，端点 `https://mcp.exa.ai/mcp`，调用 `web_search_exa`），直接获取官方/媒体正文高亮片段与发布时间，零 HTML 抓取且无反爬对抗。
- 新增稳定可用的百度网页（`baidu`）与搜狗网页（`sogou`）免密钥检索器作为国内直连及限流兜底层，复用已有 `cheerio` 解析自然结果。
- 在免密钥网页解析层建立反爬假结果相关性守卫：对多词查询检验返回结果的标题、摘要与 URL 是否与查询词存在基本语义词项重叠，拒收 Bing 等引擎返回的反爬投毒结果并触发冷却与下一引擎回退。
- 调整 `auto` 免密钥链路顺序为 `exa-mcp` → `baidu` → `sogou` → `duckduckgo` → `bing`，每个免密钥引擎在触发风控/限流/超时/反爬假结果后进入独立短暂冷却，避免连续请求放大延迟。
- 改进设置页连通性测试（`testWebSearch`）的探测查询与选项文案，使用户能准确感知并手动切换免密钥引擎。

**Non-Goals:**
- 不引入 Playwright/无头浏览器或第三方爬虫依赖，不绕过 CAPTCHA / 人机校验或伪造 TLS 指纹。
- 不改动 `src/shared/` 类型及前端工具调用协议。

## Decisions

### 1. Exa 公开免密钥 MCP 检索（`runExaMcpSearch`）
- 向 `https://mcp.exa.ai/mcp`（允许自定义 `baseURL`）发送标准 MCP JSON-RPC 2.0 `POST` 请求（`method: 'tools/call'`, `params: { name: 'web_search_exa', arguments: { query, numResults } }`），设置 `accept: application/json, text/event-stream`。
- 兼容两种 MCP HTTP 响应形态：
  - `text/event-stream` SSE 响应：提取 `data: ` 行的 JSON-RPC 负载；
  - `application/json` 直接 JSON-RPC 响应。
- 解析 `result.content[].text` 中的结构化文本块（`Title:`、`URL:`、`Published:`、`Highlights:` / `Text:`），规范化 URL 并去重，提取较长高亮摘要（最多 600 字符）与发布时间。若返回 JSON-RPC `error` 或 `isError: true` 或 HTTP 429/5xx，抛出明确错误并触发短暂冷却以自动回退到百度/搜狗。

### 2. 百度网页解析（`runBaiduSearch`）
- 请求 `https://www.baidu.com/s?wd=<query>&rn=10`（允许自定义 `baseURL`）。
- 命中 `wappass.baidu.com` / `百度安全验证` / `安全验证` 时立即判定为风控拦截并抛出明确错误。
- 仅遍历 `#content_left .c-container`（排除无 `c-container` 类的商业推广广告块），优先取容器属性 `mu` 作为真实目标 URL，过滤百度内部占位与聚合链接（`nourl.ubs.baidu.com`、`*.recommend_list.baidu.com`、`www.baidu.com/s?`、`www.baidu.com/baidu.php` 等），保留真实内容站与百科/百家号内容页。

### 3. 搜狗网页解析（`runSogouSearch`）
- 请求 `https://www.sogou.com/web?query=<query>`（允许自定义 `baseURL`）。
- 命中 `antispider` / `请输入验证码` / `安全验证` 时判定风控并抛出错误。
- 遍历 `.results .vrwrap, .results .rb`，取 `h3 a` 标题与链接，跳过站内搜索聚合链（`sogou.com/sogou?` / `sogou.com/web?`）。

### 4. 反爬假结果相关性守卫（`hasRelevantSearchResults`）
- 提取中英文查询词项校验免密钥 HTML 抓取结果与查询词的语义重叠度，拒收 Bing 等引擎返回的 HTTP 200 反爬无关页面。
- 仅对免密钥 HTML 抓取引擎（`baidu` / `sogou` / `duckduckgo` / `bing`）启用该守卫，不影响 Exa MCP 与带密钥商业 API / SearXNG 的原始语义检索返回。

### 5. `auto` 回退顺序与单引擎冷却
- 保留已配置密钥的 `primaryEngine` 最优先地位。
- 无密钥或主引擎失败时，依次尝试 `exa-mcp` → `baidu` → `sogou` → `duckduckgo` → `bing`（`www.bing.com` 与 `cn.bing.com`）。
- 维护按引擎隔离的 5 分钟冷却时间戳映射，并提供 `resetWebSearchCooldowns()` 供单元测试重置状态。

## Risks / Trade-offs

- **公开端点限流与跨境网络差异**：`mcp.exa.ai` 对匿名 IP 有速率限制且位于海外，因此将其超时控制在 8s，失败或 429 后立即冷却 5 分钟并无缝回退至国内可直连的 `baidu` → `sogou`。
- **HTML 结构漂移风险**：百度/搜狗/DDG/Bing 网页回退层依赖页面 DOM，通过五级回退与相关性守卫降低单点失效风险，高稳定性需求仍推荐配置带密钥的 Tavily / Brave / Exa / SearXNG。
