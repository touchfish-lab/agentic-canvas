# canvas-tools 规格增量

## ADDED Requirements

### Requirement: 连接画布已有元素

系统必须（MUST）提供 `connect_elements` 工具，按画布中已有的真实 `fromId` 与 `toId` 批量创建 `connector`；只允许连接可见节点（`text`、`shape`、`image`），禁止自环、悬挂引用、指向 `connector` 或 `scene` 以及重复冗余连线；未显式指定锚点时按两端元素中心相对方向自动推导四向正交锚点；所有连线必须（MUST）作为一条归因事务原子写入，`dryRun` 共享校验并产出创建计划而不修改画布。

#### Scenario: 自动推导正交锚点连接两个图形
- **WHEN** 调用 `connect_elements` 连接横向排列的节点 A 与节点 B 且未传锚点参数
- **THEN** 产出一条包含单个 `connector` 创建操作的事务，起点锚点推导为 `right`、终点锚点推导为 `left`，`affectedIds` 返回新建连线真实 ID

#### Scenario: 拒绝自环与非法目标类型
- **WHEN** `connections` 中存在 `fromId === toId`、引用不存在 ID 或指向 `connector`/`scene`
- **THEN** 返回 `invalid_params` 与出错条目 JSON Pointer，整批请求均不写入画布

#### Scenario: connect_elements dry-run 不修改画布
- **WHEN** 对合法连接请求调用 `registry.dryRun`
- **THEN** 返回包含预创建连线信息的 `PlannedChanges.creates`，画布文档与事务记录保持不变
