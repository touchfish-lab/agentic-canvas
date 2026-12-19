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
客户端 MUST 对明确的能力缺失或未配置缓存失败状态。同一 App 会话内相同向量配置的多个实例 MUST 共享失败状态，不同配置独立。分类响应以 HTTP 200 和 keyword 回退标志携带 reason，保留可用的上游状态码。旧接口的 501 和明确缺少密钥的 503 继续兼容。

#### Scenario: 不支持或未配置
- **WHEN** 返回 unsupported 或 unconfigured，随后切换画布或重建工具注册表
- **THEN** 对相同配置直接回退关键词检索，不再触达失败端点，更换配置可以重新尝试

#### Scenario: 临时异常
- **WHEN** 返回 temporary，包括没有明确能力码的 404
- **THEN** 首次仅本次回退，其他临时错误可在下次调用时重试，用户取消不转成故障

#### Scenario: 连续两次语义检索遭遇 503 未配置
- **WHEN** 旧代理首次返回 503 并注明缺少 EMBEDDING_API_KEY，同实例再次调用
- **THEN** 底层 fetch 仅调用一次

#### Scenario: 跨检索器的连续 404
- **WHEN** 同一会话同一配置连续两次收到无能力码的 404，60 秒内再次检索
- **THEN** 不发请求，返回关键词匹配。到期允许重新探测。每次降级记录分类、可用状态码、是否跳过请求和剩余等待毫秒数，不包含请求输入和上游详情

#### Scenario: 五轮检索遇到自定义网关 404
- **WHEN** V2回归01 和 V2日常30 的五条输入在同一会话依次触发混合或语义检索，中途切换画布再切回
- **THEN** 60 秒内仅两次向量请求，上游 404 均由代理返回 HTTP 200 和 temporary 分类，五轮都能返回实际的关键词命中并继续处理

#### Scenario: 按轮核对降级
- **WHEN** 同一会话多轮请求命中暂时不可用的向量配置
- **THEN** 逐轮核对本次输入、成功终态与写入，检验脱敏诊断中真实请求和退避跳过的区别

#### Scenario: 同会话内向量退避倒计时
- **WHEN** 第二次临时故障触发 60 秒退避，此后间隔 10 秒连续检索三次
- **THEN** 剩余时间依次为 50、40、30 秒，累计只发送两次向量请求，三轮均命中本地关键词结果

#### Scenario: 同一配置连续两次裸 404 后，上游恢复
- **WHEN** 同一配置连续两次裸 404 后，上游恢复
- **THEN** 到期前最后一毫秒不访问上游，到期即重新请求，检索返回有效向量结果，清除降级原因，后续查询可正常使用。

### Requirement: 向量上游网关故障静默降级

向量代理 SHALL 对上游 502/503 在原超时预算内短退避重试一次，持续故障时引导客户端使用词法检索。

#### Scenario: 短暂故障恢复
- **WHEN** 上游首次返回 502 或 503，第二次返回有效向量
- **THEN** 客户端收到有效向量并继续语义检索

#### Scenario: 连续网关错误
- **WHEN** 上游连续两次返回 502 或 503
- **THEN** 同源接口返回成功状态和词法回退信号，客户端静默使用词法检索

#### Scenario: 网关错误后连接中断
- **WHEN** 上游首次返回 502 或 503，重试请求因网络异常失败
- **THEN** 同源接口返回词法回退信号，首次请求遇到普通网络异常仍按原错误处理
