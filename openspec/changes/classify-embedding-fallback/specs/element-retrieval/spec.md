## MODIFIED Requirements
### Requirement: 向量接口返回 501/503 未配置时实例级熔断
客户端 MUST 仅对明确的能力缺失或未配置按实例缓存。分类响应以 HTTP 200 和 keyword 回退标志携带 reason，保留可用的上游状态码。旧接口的 501 和明确缺少密钥的 503 继续兼容。
#### Scenario: 不支持或未配置
- **WHEN** 返回 unsupported 或 unconfigured
- **THEN** 同实例后续检索不再请求，换配置新实例可重新尝试
#### Scenario: 临时异常
- **WHEN** 返回 temporary，包括没有明确能力码的 404
- **THEN** 首次仅本次回退，连续两次裸 404 则短暂退避，其他临时错误可立即重试，用户取消不转成故障
#### Scenario: 连续两次语义检索遭遇 503 未配置
- **WHEN** 旧代理首次返回 503 并注明缺少 EMBEDDING_API_KEY，同实例再次调用
- **THEN** 底层 fetch 仅调用一次

#### Scenario: 同一服务实例反复收到无能力码的 404
- **WHEN** 同一服务实例反复收到无能力码的 404
- **THEN** 连续两次裸 404 后暂停请求 60 秒，到期允许重新探测，并仅记录脱敏分类和状态码
