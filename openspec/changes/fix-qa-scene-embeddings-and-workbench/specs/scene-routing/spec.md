## ADDED Requirements

### Requirement: 调用关系与数据流架构图放行自由建图
当用户明确要求绘制带节点间调用关系、数据流向或自定义连线拓扑的架构图时，`guardSceneRouting` SHALL 允许使用 `create_elements` 自由排布与连线，不再强制拦截至纵向单根 `product-mindmap` 模板。

#### Scenario: 微服务调用关系架构图不被误拦
- **WHEN** 用户指令为「画一个微服务电商系统的架构图，包含用户端、网关、订单服务，用连线标明调用关系」且工具批量调用 `create_elements`
- **THEN** `guardSceneRouting` 返回 `{ ok: true }`，允许模型构建多层级节点与自定义调用连线
