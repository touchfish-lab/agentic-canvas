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
- 向 `https://mcp.exa.ai/mcp`（允许自定义 `baseURL`，支持可选 `apiKey` 通过 `Authorization: Bearer` 透传）发送标准 MCP JSON-RPC 2.0 `POST` 请求（`method: 'tools/call'`, `params: { name: 'web_search_exa', arguments: { query, numResults } }`），设置 `accept: application/json, text/event-stream`。
- 兼容两种 MCP HTTP 响应形态：
  - `text/event-stream` SSE 响应：按空行分事件块并拼接同事件连续 `data:` 行，按 JSON-RPC `id` 挑选 `error` 或含内容的 `result` 响应帧，忽略 `notifications/*` 与保活帧；
  - `application/json` 直接 JSON-RPC 响应。
- 读取响应体受 512KB 上限保护；解析 `result.content[].text` 中的结构化文本块（`Title:`、`URL:`、`Published:`、`Highlights:` / `Text:`），使用 `isSafeHttpUrl` 过滤内网/云元数据/含凭据 URL 并去重，提取高亮摘要（最多 600 字符）与发布时间。遇到 HTTP 429 时解析 `Retry-After` / `x-ratelimit-reset` 动态设定冷却时长（最长 24 小时），避免对额度耗尽的公开端点每 5 分钟重复撞 429。

### 2. 百度网页解析（`runBaiduSearch`）
- 请求 `https://www.baidu.com/s?wd=<query>&rn=10`（允许自定义 `baseURL`，响应体受 512KB 上限保护）。
- 基于最终跳转 URL（`wappass.baidu.com`）、`<title>` 标题及验证码容器判定风控，当页面包含有效 `c-container` 自然结果时不因摘要出现“百度安全验证”字样而误杀。
- 仅遍历 `#content_left .c-container`（排除商业推广广告块），优先取容器属性 `mu` 作为真实目标 URL，过滤百度内部占位、`/link` 跳转包装与聚合链接（`nourl.ubs.baidu.com`、`*.recommend_list.baidu.com`、`www.baidu.com/s`、`www.baidu.com/link`、`www.baidu.com/baidu.php` 等）以及非公网/私网 URL。

### 3. 搜狗网页解析（`runSogouSearch`）
- 请求 `https://www.sogou.com/web?query=<query>`（允许自定义 `baseURL`，响应体受 512KB 上限保护）。
- 基于最终跳转 URL（`antispider`）、`<title>` 及验证码表单判定风控，避免结果摘要含相关字样时误杀。
- 遍历 `.results .vrwrap, .results .rb`，优先读取 `data-url` / `data-shareurl` 再回退 `href`，跳过站内搜索聚合链与 `/link` 跳转链接（`sogou.com/sogou` / `sogou.com/web` / `sogou.com/link`）。

### 4. 反爬假结果相关性守卫（`hasRelevantSearchResults`）
- 使用 `Intl.Segmenter('zh-CN', { granularity: 'word' })` 提取中英文词项（避免长中文硬切噪声词），仅以标题与摘要文本作为相关性证据（排除 URL 查询串回声与搜索引擎自身回声条目），取消单条/单词查询的无条件放行，同时放行跨语言（中英混合查询命中英文结果）与两词单结果场景。
- 相关性守卫拒绝仅针对当前 query 触发下一引擎回退，不将对应引擎拉入 5 分钟全站冷却；仅对免密钥 HTML 抓取引擎（`baidu` / `sogou` / `duckduckgo` / `bing`）启用该守卫。

### 5. `auto` 回退顺序、总预算与冷却管理
- 保留已配置密钥的 `primaryEngine` 最优先地位；所有候选共享调用方传入的总 `timeoutMs` 截止时间（避免 10s 连通测试被多引擎串行放大至 46s）。
- 无密钥或主引擎失败时，依次尝试 `exa-mcp` → `baidu` → `sogou` → `duckduckgo` → `bing`（`www.bing.com` 与 `cn.bing.com`），多 query 在 `auto` 模式下由首个 query 实时探测刷新冷却态后再并发其余 query。
- 引擎成功时立即清除冷却；全部免密钥引擎均在冷却中时按到期时间升序尝试全部候选（不再截断丢弃 DDG/Bing），最终失败摘要明确列出失败原因与冷却跳过项。

## Risks / Trade-offs

- **公开端点限流与跨境网络差异**：`mcp.exa.ai` 免费匿名池存在全局日额度限流（实测在高峰期可能返回 HTTP 429 与 `retry-after` 约十余小时），因此实现解析 `Retry-After` / `x-ratelimit-reset` 动态冷却并无缝回退至国内可直连的 `baidu` → `sogou` → `duckduckgo` → `bing`，同时支持用户为 `exa-mcp` 填入自有 Exa API Key。
- **HTML 结构漂移风险**：百度/搜狗/DDG/Bing 网页回退层依赖页面 DOM，通过五级回退与相关性守卫降低单点失效风险，高稳定性需求仍推荐配置带密钥的 Tavily / Brave / Exa / SearXNG。
