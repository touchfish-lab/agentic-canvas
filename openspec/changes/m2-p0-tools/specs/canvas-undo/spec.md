# canvas-undo 规格增量

## ADDED Requirements

### Requirement: 撤销保留 Agent 事务历史

过渡实现必须（MUST）在 undo/redo 时保留画布事务历史（`keepTransactions`），但必须（MUST）保证模型 context 不引用已被撤销且不存在的元素。

#### Scenario: 撤销创建
- **WHEN** 用户创建元素后撤销
- **THEN** 文档回到创建前，事务历史仍保留；context history 不得报告一个已不存在的元素 ID

### Requirement: 撤销事务化（目标）

最终实现必须（MUST）把 undo 本身作为一条归因事务提交，携带 origin、actorId、episode、HLC 与可追溯的逆向操作；该目标完成前，`liveIds` 存在性过滤是兼容层。

#### Scenario: 事务级撤销
- **WHEN** 用户撤销一笔已提交事务
- **THEN** 产生一条新的可归因撤销事务，原始事务保留，context 从当前文档派生
