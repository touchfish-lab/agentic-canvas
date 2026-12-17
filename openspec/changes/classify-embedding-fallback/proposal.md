## Why
#366 记录两个场景的向量接口 502。代理对不支持端点、网关故障和网络异常未统一区分，还会返回上游正文。
## What Changes
定义向量故障类型，隔离不支持的端点，保留临时错误恢复和关键词检索。
## Capabilities
### Modified Capabilities
- element-retrieval: 向量降级分类与会话内按配置缓存。
## Impact
仅同源代理、客户端检索与 App 的检索器装配，不改共享类型、聊天生成或凭据选择。
