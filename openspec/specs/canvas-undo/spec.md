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

### Requirement: 模态弹窗打开期间撤销与重做快捷键被忽略

页面存在打开的模态弹窗（`role="dialog"` 且 `aria-modal="true"`）时，`Ctrl/Cmd+Z` 与 `Ctrl/Cmd+Shift+Z` 必须（MUST）被忽略，撤销栈与重做栈必须（MUST）保持不变，且不得因事件目标不是元素节点而抛出异常；弹窗关闭后这两个快捷键必须（MUST）恢复生效。

#### Scenario: 确认弹窗打开时按 Ctrl+Z 与 Ctrl+Shift+Z 撤销栈不变

- **WHEN** 画布存在可撤销与可重做历史，确认弹窗打开后用户按 `Ctrl/Cmd+Z` 与 `Ctrl/Cmd+Shift+Z`
- **THEN** 画布文档不变，撤销与重做按钮的可用状态不变；关闭弹窗后再按 `Ctrl/Cmd+Z` 可正常撤销
