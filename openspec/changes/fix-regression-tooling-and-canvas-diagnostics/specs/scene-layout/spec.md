## ADDED Requirements

### Requirement: 思维导图节点预算与超限反馈
`create_scene` 的 mindmap MUST 在写入前计算根节点、标题/说明子元素之外的语义图节点总数，并执行统一的 48 节点语义预算。超限 MUST 返回 `invalid_params`，错误需包含请求节点数、允许上限和需精简的最少数量，并询问用户是否精简；不得静默丢弃节点或写入部分场景。工具说明 MUST 暴露相同上限。

#### Scenario: 预算内创建
- **WHEN** mindmap 语义节点数为 47 或 48
- **THEN** 创建成功且场景写入为一个事务

#### Scenario: 超出预算拒绝且建议降级
- **WHEN** mindmap 语义节点数为 49 或 51
- **THEN** 返回包含实际数量、48 上限和可执行建议的错误，CanvasStore 不变

#### Scenario: 大图删减回归可执行
- **WHEN** 使用恰好 48 个分支节点的多层导图创建后请求删除第三级分支
- **THEN** 回归先确认初始场景创建成功，再验证真实删除与剩余图结构
