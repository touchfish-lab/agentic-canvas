# scene-routing Specification

## Purpose

定义结构化请求的路由门禁:用户明确要求时间线、横评、产品海报或结构图等结构化产出、且 create_elements 一次创建 ≥ 8 个元素时,必须拒绝执行并返回可重试错误,引导改用 create_scene 对应模板;小范围补充则放行。保证结构化场景走模板产出而非散装元素。

## Requirements

### Requirement: 结构化请求必须路由到场景模板

结构化场景路由门禁 `guardSceneRouting` 不得（MUST NOT）强行拦截模型通过 `create_elements` 自由创作思维导图、架构图、时间线、横评或混合图形；系统必须（MUST）以「快捷模板 `create_scene` + 自由建图 `create_elements`（含声明式自动布局与防重叠）」双轨方式把版式与表现力选择权交给模型与用户，仅保留工具入参语义校验与画布体检护航。

#### Scenario: 时间线

- **WHEN** 用户说“做一个林李大战时间线”，模型调用 create_elements 创建 20 个元素
- **THEN** 路由门禁放行自由创作，不再因关键词强制拒绝

#### Scenario: 思维导图允许自由建图或选用 mindmap 模板

- **WHEN** 用户说“画一个计算机网络的思维导图”，模型选择调用 create_elements（配合自动布局）或 create_scene(template="mindmap")
- **THEN** 两条路径均被路由门禁放行，模型可自由混搭图形、配色与跨分支连线

#### Scenario: 小范围补充

- **WHEN** 用户说“在时间线里补一个节点”，create_elements 只创建 1 个元素
- **THEN** 门禁放行

### Requirement: 调用关系与数据流架构图放行自由建图
当用户明确要求绘制带节点间调用关系、数据流向或自定义连线拓扑的架构图时，`guardSceneRouting` SHALL 允许使用 `create_elements` 自由排布与连线，不再强制拦截至纵向单根 `product-mindmap` 模板。

#### Scenario: 微服务调用关系架构图不被误拦
- **WHEN** 用户指令为「画一个微服务电商系统的架构图，包含用户端、网关、订单服务，用连线标明调用关系」且工具批量调用 `create_elements`
- **THEN** `guardSceneRouting` 返回 `{ ok: true }`，允许模型构建多层级节点与自定义调用连线
