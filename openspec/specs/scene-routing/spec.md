# scene-routing Specification

## Purpose

定义结构化请求的路由门禁:用户明确要求时间线、横评、产品海报或结构图等结构化产出、且 create_elements 一次创建 ≥ 8 个元素时,必须拒绝执行并返回可重试错误,引导改用 create_scene 对应模板;小范围补充则放行。保证结构化场景走模板产出而非散装元素。

## Requirements

### Requirement: 结构化请求必须路由到场景模板

当用户明确要求时间线、横评或结构图，且 `create_elements` 一次创建 ≥ 8 个元素时，系统必须（MUST）拒绝该工具执行，并返回可重试错误，要求使用 `create_scene` 对应模板（`timeline`、`comparison-table`、`product-mindmap`）；海报类请求不再路由到场景模板。

#### Scenario: 时间线

- **WHEN** 用户说“做一个林李大战时间线”，模型调用 create_elements 创建 20 个元素
- **THEN** 工具返回 invalid_params，消息包含 create_scene 与 timeline，store 不变

#### Scenario: 小范围补充

- **WHEN** 用户说“在时间线里补一个节点”，create_elements 只创建 1 个元素
- **THEN** 门禁放行
