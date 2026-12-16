# element-retrieval Specification

## Purpose

定义元素检索契约:只读工具 search_elements 按关键词匹配元素文本与 scene spec,返回真实元素 ID 与摘要,不产生任何事务。供 Agent 与用户在修改前定位目标元素。

## Requirements

### Requirement: 关键词元素检索

系统必须（MUST）提供只读 `search_elements` 工具，按关键词匹配元素文本与 scene spec，返回真实元素 ID。

#### Scenario: 查找时间线

- **WHEN** 用户问“哪些元素和时间线有关”
- **THEN** 模型可调用 search_elements，返回 scene 元素 ID 与摘要，不产生事务

### Requirement: 可插拔元素检索接口与向量余弦相似度检索

系统必须（MUST）抽象统一的 `CanvasElementSearcher` 接口，支持在 `keyword`、`semantic` 与 `hybrid` 三种检索模式下共用同一工具入口 `search_elements`；在 `semantic` 与 `hybrid` 模式下必须（MUST）通过同源 `/api/embeddings` 代理获取文本向量并计算余弦相似度排序，且按内容指纹缓存元素与查询向量避免重复请求。

#### Scenario: 语义检索跨词面召回相关元素

- **WHEN** 画布包含文本为「服务端接口限流保护方案」的节点，调用 `search_elements(query="API 并发熔断策略", mode="semantic")` 且 `/api/embeddings` 返回高余弦相似度向量
- **THEN** 返回结果包含该节点真实 ID，`output.effectiveProvider` 为 `"embedding"`，且不产生画布事务

#### Scenario: 混合检索融合精确匹配与语义相似度

- **WHEN** 调用 `search_elements(query="网关限流", mode="hybrid")` 且 `/api/embeddings` 可用
- **THEN** 检索器融合向量余弦得分与关键词匹配得分排序返回，`output.effectiveProvider` 为 `"hybrid"`

### Requirement: 语义检索缺省密钥与异常自动回退

当未配置向量 API 密钥（服务端 `/api/embeddings` 返回 HTTP 503）或网络不可达时，`semantic` 与 `hybrid` 模式必须（MUST）自动回退到本地关键词分词相关性检索，并在结果中明确标明 `effectiveProvider="keyword"` 与 `degradedReason`，不得阻塞工具调用或伪装向量命中。

#### Scenario: 未配置向量密钥时优雅回退

- **WHEN** 服务端未设置 `EMBEDDING_API_KEY` 与 `OPENAI_API_KEY`，调用 `search_elements(query="限流 方案", mode="semantic")`
- **THEN** 工具成功返回基于本地分词匹配的候选元素列表，`output.effectiveProvider` 为 `"keyword"` 且 `output.degradedReason` 说明回退原因

### Requirement: 向量接口返回 501/503 未配置时实例级熔断
当 `createHttpEmbeddingProvider` 收到 `/api/embeddings` 返回 HTTP `501` 或 `503` 时，SHALL 在当前实例内缓存不可用状态，后续调用直接抛出 `EmbeddingUnavailableError` 回退本地检索，不再重复发起必然失败的网络请求。

#### Scenario: 连续两次语义检索遭遇 503 未配置
- **WHEN** `/api/embeddings` 首次返回 `503 Service Unavailable`，随后同一 provider 实例再次执行 `embed()`
- **THEN** 底层 `fetch` 仅被调用 1 次，第二次直接抛出 `EmbeddingUnavailableError`
