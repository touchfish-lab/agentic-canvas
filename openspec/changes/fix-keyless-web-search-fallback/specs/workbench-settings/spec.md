## ADDED Requirements

### Requirement: 设置面板免密钥搜索引擎选项与多词连通性探测
工作台「设置 → 联网搜索」SHALL 提供 `exa-mcp`（Exa 免费检索）、`baidu`（百度网页）与 `sogou`（搜狗网页）免密钥预设选项，并在 `auto` 模式说明中如实呈现五级自动回退链；服务端 `testWebSearch` SHALL 使用多词查询执行连通性探测，避免单热词缓存掩盖搜索引擎反爬假结果问题。

#### Scenario: 用户在设置面板切换并保存免密钥引擎
- **WHEN** 用户在联网搜索面板选择「Exa 免费检索」或「百度网页」并保存，且未填写 API Key
- **THEN** 服务端接受免密钥配置、落盘保存并在公开视图中返回 `configured: true` 与对应的免密钥 `engine`

#### Scenario: 连通性测试拒绝仅返回反爬假结果的引擎
- **WHEN** 服务端执行 `testWebSearch({ engine: 'bing' })`，而上游对多词探测查询返回完全无关的反爬假页面
- **THEN** `testWebSearch` 返回 `ok: false` 与明确的失败说明，不得误报「搜索连通成功」
