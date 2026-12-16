## MODIFIED Requirements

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
