## Context

在无商业搜索 API Key 的默认部署场景下，Agent 调用 `web_search` / `research_web` 依赖服务端 `/api/web-search` 的 `engine: 'auto'` 免密钥回退链。由于 DuckDuckGo 对非交互式 HTTP 客户端普遍返回 202 校验，而 Bing 对无浏览器 TLS 指纹的请求返回 HTTP 200 的反爬无关页面（假结果），导致免密钥搜索完全不可用且不会触发错误回退。

## Goals / Non-Goals

**Goals:**
- 新增稳定可用的百度网页（`baidu`）与搜狗网页（`sogou`）免密钥检索器，复用已有 `cheerio` 解析自然结果，对中英文查询均可返回真实网页来源与摘要。
- 在免密钥网页解析层建立反爬假结果相关性守卫：对多词查询检验返回结果的标题、摘要与 URL 是否与查询词存在基本语义词项重叠，拒收 Bing 等引擎返回的反爬投毒结果并触发冷却与下一引擎回退。
- 调整 `auto` 免密钥链路顺序为 `baidu` → `sogou` → `duckduckgo` → `bing`，每个免密钥引擎在触发风控/反爬后进入独立短暂冷却，避免连续请求放大延迟。
- 改进设置页连通性测试（`testWebSearch`）的探测查询与选项文案，使用户能准确感知并手动切换免密钥引擎。

**Non-Goals:**
- 不引入 Playwright/无头浏览器或第三方爬虫依赖，不绕过 CAPTCHA / 人机校验。
- 不改动 `src/shared/` 类型及前端工具调用协议。

## Decisions

### 1. 百度网页解析（`runBaiduSearch`）
- 请求 `https://www.baidu.com/s?wd=<query>&rn=10`（允许自定义 `baseURL`）。
- 命中 `wappass.baidu.com` / `百度安全验证` / `安全验证` 时立即判定为风控拦截并抛出明确错误。
- 仅遍历 `#content_left .c-container`（排除无 `c-container` 类的商业推广广告块），优先取容器属性 `mu` 作为真实目标 URL（避免二次跳转请求），过滤百度内部占位与聚合链接（`nourl.ubs.baidu.com`、`*.recommend_list.baidu.com`、`www.baidu.com/s?`、`www.baidu.com/baidu.php` 等），保留真实内容站与 `baike.baidu.com` / `baijiahao.baidu.com` 等内容页。
- 标题取 `h3 a` 文本；摘要优先取常见正文摘要容器，回退至移除 `h3 / script / style` 后的清洗文本（剔除「播报」「暂停」「百度快照」等 UI 杂项）。

### 2. 搜狗网页解析（`runSogouSearch`）
- 请求 `https://www.sogou.com/web?query=<query>`（允许自定义 `baseURL`）。
- 命中 `antispider` / `请输入验证码` / `安全验证` 时判定风控并抛出错误。
- 遍历 `.results .vrwrap, .results .rb`，取 `h3 a` 标题与链接，跳过站内搜索聚合链（`sogou.com/sogou?` / `sogou.com/web?`）；摘要优先取正文文本容器，回退至移除标题、脚本与「推荐您搜索」等尾巴后的清洗文本。

### 3. 反爬假结果相关性守卫（`hasRelevantSearchResults`）
- 从 `query` 提取有意义的检索词项：
  - 英文/数字词（小写、长度 >= 2、剔除常见停用词）；
  - 中文连续片段：拆分为 2-4 字词段（如短片段直接作为一个词项；较长连续中文提取首尾与非重叠/滑动双字词项，避免单个高频字误撞）。
- 判定规则：
  - 当提取出的独立词项少于 2 个（单字或单热词查询）时，若所有结果均未命中该词项（仅在结果数 >= 3 时判定为明显投毒）才判不相关，兼容精简单测与短词查询；
  - 当独立词项 >= 2 个（典型真实多词查询，如「英雄联盟 S16 2026 赛程」「iPhone 17 Pro 价格 参数」「League of Legends 2026 schedule」）时，要求候选结果中至少存在 1 条命中 >= 2 个独立词项（或词项覆盖率达到阈值），否则判定为反爬无关页面并拒绝接收，触发冷却与回退。
- 仅对免密钥 HTML 抓取引擎（`baidu` / `sogou` / `duckduckgo` / `bing`）启用该守卫，不影响带密钥商业 API（Tavily / Brave / Exa / DeepSeek / Anthropic）与 SearXNG 的原始返回。

### 4. `auto` 回退顺序与单引擎冷却
- 保留已配置密钥的 `primaryEngine` 最优先地位。
- 无密钥或主引擎失败时，依次尝试 `baidu` → `sogou` → `duckduckgo` → `bing`（`www.bing.com` 与 `cn.bing.com`）。
- 维护按引擎隔离的 5 分钟冷却时间戳映射（触发人机校验、超时或反爬假结果拒收时置入冷却），并提供 `resetWebSearchCooldowns()` 供单元测试重置状态，避免用例间串扰。

### 5. `testWebSearch` 与设置 UI 同步
- `provider-config.ts` 注册 `baidu`、`sogou` 的默认 URL、空模型与中文标签；`testWebSearch` 探测查询改为 `'OpenAI API documentation'`（3 个独立词项，避免被 Bing 单热词缓存欺骗）。
- 前端 `src/app/providerSettings.ts` 与 `src/app/ui/WebSearchSettingsSection.tsx` 同步新增「百度网页」「搜狗网页」芯片与 `auto` 模式提示说明。

## Risks / Trade-offs

- **HTML 结构漂移风险**：免密钥网页搜索天然依赖目标站点 DOM 结构；通过多引擎四级回退（百度 → 搜狗 → DuckDuckGo → Bing）及相关性守卫降低单点失效风险，同时在 UI 仍推荐高稳定性需求用户配置 Tavily / Brave / SearXNG。
- **单测隔离**：模块级冷却状态若不清理会影响后续测试，导出 `resetWebSearchCooldowns()` 并在测试 `beforeEach` 中清理。
