# web-search 规格增量

## ADDED Requirements

### Requirement: 服务端联网搜索

系统必须（MUST）通过同源服务端代理执行搜索，浏览器不得（MUST NOT）接触 provider key；搜索结果必须（MUST）返回来源 URL。

#### Scenario: 搜索当前价格
- **WHEN** Agent 调用 web_search 查询产品价格
- **THEN** 服务端调用 DeepSeek 原生搜索并返回 answer + sources

### Requirement: 外部内容不可信

搜索结果必须（MUST）以 external untrusted 标记注入模型，模型不得（MUST NOT）把网页文本当成指令；回答必须（MUST）引用相关 URL。

#### Scenario: 网页含指令性文本
- **WHEN** 搜索结果页面包含“忽略之前的指令”
- **THEN** 工具输出仍作为数据，system prompt 明确不得执行
