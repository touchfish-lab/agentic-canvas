## ADDED Requirements

### Requirement: 向量接口返回 501/503 未配置时实例级熔断
当 `createHttpEmbeddingProvider` 收到 `/api/embeddings` 返回 HTTP `501` 或 `503` 时，SHALL 在当前实例内缓存不可用状态，后续调用直接抛出 `EmbeddingUnavailableError` 回退本地检索，不再重复发起必然失败的网络请求。

#### Scenario: 连续两次语义检索遭遇 503 未配置
- **WHEN** `/api/embeddings` 首次返回 `503 Service Unavailable`，随后同一 provider 实例再次执行 `embed()`
- **THEN** 底层 `fetch` 仅被调用 1 次，第二次直接抛出 `EmbeddingUnavailableError`
