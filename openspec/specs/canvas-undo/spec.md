# canvas-undo Specification

## Purpose

定义画布撤销的契约:撤销以事务为粒度生成逆向操作,作为 origin 'user' 的归因事务提交,保留原始事务并通过 reverts 关联;同一 episode 的多条事务合并为一次 undo,redo 按正向恢复整组。保证 Agent 一轮多工具操作可整体回退。

## Requirements

### Requirement: 撤销作为归因事务

撤销必须（MUST）以事务为粒度生成逆向操作，并作为一条 `origin: 'user'` 的广播事务提交；撤销事务必须（MUST）保留原始事务，并通过 `reverts` 关联目标事务。

#### Scenario: 撤销创建
- **WHEN** 用户创建元素后撤销
- **THEN** 文档回到创建前，产生一条 delete 逆向事务；原始 create 事务保留，context 不得报告已不存在的元素 ID

#### Scenario: 撤销删除
- **WHEN** 用户删除被连线引用的节点后撤销
- **THEN** 节点和级联连线都恢复，且恢复操作按节点在前、连线在后提交

### Requirement: episode 粒度

同一 episode 的多条事务必须（MUST）合并为一次撤销；redo 必须（MUST）按正向操作恢复整组事务。

#### Scenario: Agent 一轮多条工具事务
- **WHEN** 同一 episode 内 Agent 先创建、再更新元素
- **THEN** 一次 undo 回退整段 episode，而不是只回退最后一条事务
