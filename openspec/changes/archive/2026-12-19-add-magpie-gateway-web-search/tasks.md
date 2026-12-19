## 1. 服务端 Magpie 网关搜索适配

- [x] 1.1 在 `src/server/web-search.ts` 中扩展 `WebSearchEngine` 与 `isKeylessSearchEngine` 加入 `magpie`，实现 `resolveMagpieSearchEndpoint` 地址归一化
- [x] 1.2 在 `src/server/web-search.ts` 中实现 `runMagpieSearch`（MCP Streamable HTTP `tools/call` 调用、JSON/SSE 解析、错误检测与编号结果归一化）并接入 `runSingleEngineSearch`

## 2. 服务端配置注册与同源复用

- [x] 2.1 在 `src/server/provider-config.ts` 中注册 `magpie` 引擎元数据、默认地址与中文标签，并新增 `isLikelyMagpieProvider` 判定
- [x] 2.2 更新 `toWebSearchPublicView`、`resolveImplicitKeyedSearch`、`getWebSearchOptions` 与 `testWebSearch`，支持 Magpie 模型档位复用及同源网关密钥安全复用

## 3. 前端设置面板与复用交互

- [x] 3.1 在 `src/app/providerSettings.ts` 中同步 `WebSearchEngine`、`WEB_SEARCH_PROVIDERS` 与 `isLikelyMagpieProvider`
- [x] 3.2 在 `src/app/ui/WebSearchSettingsSection.tsx` 与 `src/app/ui/ProviderSettingsSection.tsx` 中支持「Magpie 网关」配置（含从活跃 Magpie 档位预填地址、可选密钥字段）及模型页搜索复用开关

## 4. 测试与验证

- [x] 4.1 补充 `src/server/__tests__/web-search.test.ts`、`src/server/__tests__/provider-config.test.ts` 与 `src/app/__tests__/provider-settings.test.tsx` 单元测试
- [x] 4.2 运行 `openspec validate`、本机 Magpie 网关实测及全量本地 CI 门禁校验
