# canvas-store Specification

## Purpose

画布状态的唯一数据源与唯一写入路径。本规格约束 store 的写入语义(事务为唯一入口、整体成功或整体失败、必填归因字段)、结构不变量检查(引用存在、连线两端有效、元素字段结构性完整)、快照读取与事件订阅、`highlight` / `focus` 瞬态状态、撤销语义、元素级 last-write-wins 冲突策略,以及画布文档与执行记录的分键持久化。目标是保证任何 bug 路径都无法把画布写进不可恢复状态。

## Requirements
### Requirement: 元素级字段完整性

store 必须在(MUST)每次写入(构造注入、`reset`、事务提交)的结构不变量检查中,对每个元素执行元素级字段完整性校验:`position` 必须为含有限数值 `x`/`y` 的对象;`size` 必须为含非负有限数值 `width`/`height` 的对象;text/shape 元素的 `text` 必须为字符串;shape 元素的 `shapeKind` 必须属于已定义的图形种类;`style` 必须为非 null 且非数组的对象;连线元素的可选 `text` 若存在必须为字符串,`fromAnchor` / `toAnchor` 若存在必须为已定义的锚点值。

任一字段不合规时,store 必须(MUST)拒绝该次写入并保持画布状态与写入前一致。损坏数据必须(MUST NOT)流入渲染层:渲染层对 `style` 等对象整体解引用,缺字段会在渲染期抛异常导致整块画布白屏,因此该拦截必须发生在写入边界,由恢复链路以空画布兜底。

本要求只覆盖字段的**结构性**完整性;字段取值语义(如 `style.fontSize` 的取值范围、`textAlign` 的枚举)由工具入参 schema 在模型侧收口,store 不重复实现。

#### Scenario: 缺失 style 的元素被拒绝

- **WHEN** 一个 `type: 'text'` 或 `type: 'shape'` 的元素在事务中提交,但其 `style` 字段缺失
- **THEN** store 抛出结构不变量错误并整体回滚该事务,画布元素集合保持提交前的状态,不出现该元素

#### Scenario: style 为非对象值被拒绝

- **WHEN** 元素的 `style` 为 `null`、字符串或数组
- **THEN** store 抛出结构不变量错误并整体回滚,错误信息指明 `style` 必须是对象

#### Scenario: 合法最小 style 通过校验

- **WHEN** text / shape / connector 三类元素均以 `style: {}` 提交且其余字段完整
- **THEN** 事务提交成功,元素进入画布文档

#### Scenario: 注入入口与事务入口同一收口

- **WHEN** 通过构造函数注入或 `reset` 传入的文档中含有缺失 `style` 的元素
- **THEN** 该次注入被拒绝,store 保持注入前的状态(与事务提交的不变量检查行为一致)

