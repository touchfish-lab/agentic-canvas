## ADDED Requirements

### Requirement: 不支持向量接口的服务商不自动复用 Embeddings 配置
当未显式配置 `EMBEDDING_API_KEY` / `EMBEDDING_BASE_URL` 时，`ProviderConfigStore.getEmbeddingsOptions` SHALL 不自动复用已知不支持 OpenAI `/embeddings` 端点的服务商（如 `deepseek` 预设或 `*.deepseek.com` 域名），避免产生 502 错误噪声。

#### Scenario: DeepSeek 配置下调用 getEmbeddingsOptions
- **WHEN** 本地配置激活为 `deepseek` 预设且未设置 `EMBEDDING_*` 环境变量
- **THEN** `getEmbeddingsOptions()` 不返回 DeepSeek 的 `apiKey` 与 `baseURL`
