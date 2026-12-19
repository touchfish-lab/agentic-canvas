## 1. 服务端免密钥搜索与相关性守卫

- [x] 1.1 在 `src/server/web-search.ts` 扩展 `WebSearchEngine` 与 `isKeylessSearchEngine`，新增 `exa-mcp`、`baidu` 与 `sogou` 引擎类型及默认地址常量
- [x] 1.2 实现 `runExaMcpSearch`（调用 Exa 公开免密钥 MCP JSON-RPC 端点，兼容 SSE 与 JSON 响应并解析结构化 Title/URL/Published/Highlights）
- [x] 1.3 实现 `runBaiduSearch`（解析自然结果 `mu` 真实链接、标题与摘要，过滤广告、站内占位链接与安全验证页）
- [x] 1.4 实现 `runSogouSearch`（解析自然结果链接、标题与摘要，过滤站内聚合链接与反爬验证页）
- [x] 1.5 实现查询相关性守卫 `hasRelevantSearchResults` 与按引擎隔离的冷却机制，并在 `runBaiduSearch`、`runSogouSearch`、`runDuckDuckGoSearch`、`runBingSearch` 中接入反爬无关结果拒收
- [x] 1.6 将 `runAutoSearch` 免密钥回退链更新为 `exa-mcp → baidu → sogou → duckduckgo → bing`，并导出 `resetWebSearchCooldowns` 供单测隔离

## 2. 服务端配置与连通性测试

- [x] 2.1 在 `src/server/provider-config.ts` 注册 `exa-mcp`、`baidu` 与 `sogou` 的引擎枚举、默认 URL、默认模型与展示名称
- [x] 2.2 更新 `testWebSearch` 的探测 query 为多词查询（`OpenAI API documentation`），确保连通测试能够识别反爬假结果

## 3. 设置面板前端同步

- [x] 3.1 在 `src/app/providerSettings.ts` 同步 `WebSearchEngine` 类型与 `WEB_SEARCH_PROVIDERS` 元数据（新增 Exa 免费检索、百度网页、搜狗网页，更新自动模式提示）
- [x] 3.2 更新 `src/app/ui/WebSearchSettingsSection.tsx` 中的自动回退说明文案

## 4. 测试与全量验证

- [x] 4.1 在 `src/server/__tests__/web-search.test.ts` 补充 Exa MCP（SSE/JSON 与错误响应）、百度/搜狗解析与过滤、Bing 反爬假结果拒收、`auto` 回退顺序、单引擎冷却与失败汇总单测
- [x] 4.2 同步/补充 `src/server/__tests__/provider-config.test.ts` 覆盖 `exa-mcp` / `baidu` / `sogou` 免密钥配置与 `testWebSearch` 行为
- [x] 4.3 执行本地实测（真实中英文查询）及全量非 E2E CI 门禁（`lint`、`format:check`、`typecheck`、`test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate --all --strict`）
