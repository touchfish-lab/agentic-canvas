# canvas-store Specification

## Purpose

画布状态的唯一数据源与唯一写入路径。本规格约束 store 的写入语义(事务为唯一入口、整体成功或整体失败、必填归因字段)、结构不变量检查(引用存在、连线两端有效、元素字段结构性完整)、快照读取与事件订阅、`highlight` / `focus` 瞬态状态、撤销语义、元素级 last-write-wins 冲突策略,以及画布文档与执行记录的分键持久化。目标是保证任何 bug 路径都无法把画布写进不可恢复状态。

> 来源:`m0-foundation`(事务/不变量/订阅/瞬态/撤销/LWW/持久化)、`m1-vertical-slice`(刷新恢复)、`m1-style-invariant`(元素级字段完整性)、`m1-corrupt-data-warning`(存储读取语义)的规格增量已并入本文件。这些 change 的其余增量(渲染、面板、工具协议等)属于各自 change 的归档范围。

## Requirements

### Requirement: 事务是唯一写入路径

画布状态的写入必须(MUST)且只能通过事务 API 完成:一次事务包含一组操作(batch 形态)与必填的 `origin`(`'user' | 'agent'`)、`actorId`、`episode` 字段。任何绕过事务 API 的状态修改途径必须(MUST)被类型系统或运行时阻止。

瞬态状态(`highlight` / `focus` / `selection`)不属于画布文档内容,不受本要求约束。

#### Scenario: 缺失归因字段的写入被拒绝

- **WHEN** 调用方提交一个缺少 `origin`、`actorId` 或 `episode` 的事务
- **THEN** store 拒绝该事务并抛出错误,画布状态保持不变

#### Scenario: Agent 写入被归因

- **WHEN** Agent 通过工具调用产生一次画布改写
- **THEN** 对应事务的 `origin` 为 `'agent'`,`actorId` 标识 Agent,该归因可在日志与渲染中区分

#### Scenario: 用户写入被归因

- **WHEN** 用户通过工具栏或双击在画布上创建元素
- **THEN** 对应事务的 `origin` 为 `'user'`,`actorId` 标识当前用户

### Requirement: 事务原子性

一个事务内的全部操作必须(MUST)整体成功或整体失败:任一操作失败时,事务内已执行的操作必须(MUST)回滚,画布状态保持事务前的值。

#### Scenario: 事务中途失败

- **WHEN** 一个包含两个操作的事务在第二个操作上校验失败
- **THEN** 第一个操作的效果不生效,画布状态与事务提交前一致,调用方收到整体失败的结果

#### Scenario: 多元素事务因单个非法元素整体回滚

- **WHEN** 一笔事务包含 2 个合法元素与 1 个字段不合法的元素
- **THEN** 事务被整体拒绝,2 个合法元素同样不进入画布,元素集合与提交前完全相同,执行记录中不新增该事务

### Requirement: 结构不变量检查

store 必须在(MUST)每次写入(构造注入、`reset`、事务提交)前执行结构不变量检查:元素引用必须存在、connector 两端必须有效、禁止自环连线与「连线端点指向另一条连线」。检查失败的写入必须被拒绝,保证任何 bug 路径都无法把画布写进不可恢复状态。

#### Scenario: 悬挂引用被拒绝

- **WHEN** 一个事务试图写入引用不存在元素的 connector
- **THEN** store 拒绝该事务并返回结构校验错误

#### Scenario: 构造与 reset 注入同样受检

- **WHEN** 通过构造函数注入或 `reset` 传入的文档含有结构不合法元素
- **THEN** 该次注入被拒绝,store 保持注入前的状态(与事务提交的不变量检查行为一致)

### Requirement: 元素级字段完整性

store 必须在(MUST)每次写入(构造注入、`reset`、事务提交)的结构不变量检查中,对每个元素执行元素级字段完整性校验:`position` 必须为含有限数值 `x`/`y` 的对象;`size` 必须为含非负有限数值 `width`/`height` 的对象;text/shape 元素的 `text` 必须为字符串;shape 元素的 `shapeKind` 必须属于已定义的图形种类;`style` 必须为非 null 且非数组的对象;连线元素的可选 `text` 若存在必须为字符串,`fromAnchor` / `toAnchor` 若存在必须为已定义的锚点值。

任一字段不合规时,store 必须(MUST)拒绝该次写入并保持画布状态与写入前一致。损坏数据必须(MUST NOT)流入渲染层:渲染层对 `style` 等对象整体解引用,缺字段会在渲染期抛异常导致整块画布白屏,因此该拦截必须发生在写入边界,由恢复链路以空画布兜底。

本要求只覆盖字段的**结构性**完整性;字段取值语义(如 `style.fontSize` 的取值范围、`textAlign` 的枚举)由工具入参 schema 在模型侧收口,store 不重复实现。

#### Scenario: 缺失 style 的元素被拒绝

- **WHEN** 一个 `type: 'text'`、`type: 'shape'` 或 `type: 'connector'` 的元素在事务中提交,但其 `style` 字段缺失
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

### Requirement: 快照读取与事件订阅

store 必须(MUST)提供画布快照的同步读取接口与状态变更的事件订阅接口。事务提交后,订阅者必须(MUST)收到包含该事务信息的事件。

#### Scenario: 订阅者收到变更事件

- **WHEN** 一个事务被提交进 store
- **THEN** 已注册的订阅者收到包含该事务内容与归因信息的事件,快照读取返回更新后的状态

#### Scenario: 快照不可变

- **WHEN** 调用方持有某个快照后 store 继续提交事务
- **THEN** 该快照内容不被就地修改,调用方无法通过快照写入 store

### Requirement: highlight 与 focus 瞬态状态

store 必须(MUST)提供 `highlight` 与 `focus` 瞬态状态,用于对话面板引用元素后定位高亮画布元素。瞬态状态不进入持久化数据。

#### Scenario: 面板引用定位

- **WHEN** 用户在对话面板点击一条引用了特定元素的回复
- **THEN** store 的瞬态状态标记该元素为高亮,画布渲染层将其定位并高亮显示

### Requirement: 撤销语义

撤销必须(MUST)以事务为粒度:按事务内被改元素执行逆向 patch(删除事务新建的元素、恢复事务删除的元素、被修改的元素恢复到事务前状态),撤销粒度为一条用户指令下的整段执行(episode)。撤销本身必须(MUST)作为一条广播事务提交,所有协同端一致回退。被撤销的执行必须在(MUST)执行历史中标记。撤销必须(MUST)保留用户在目标事务之后对其他元素的全部编辑。

> M1 状态:接口与语义已冻结,实现排在 M2(见 `m1-vertical-slice` 非目标)。本要求描述的是目标行为。

#### Scenario: 撤销 Agent 改写保留用户编辑

- **WHEN** Agent 通过一个事务创建了元素 X,随后用户手动移动了元素 Y,然后用户请求撤销 Agent 最近一次改写
- **THEN** 元素 X 被移除,元素 Y 的位置保持用户移动后的值,执行历史中该 Agent 执行被标记为已撤销

#### Scenario: 撤销在全端一致

- **WHEN** 协同模式下端 A 提交一条撤销事务
- **THEN** 其他端应用同一逆向 patch,画布状态与端 A 一致

### Requirement: 元素级 last-write-wins 冲突策略

协同模式下,不同端对同一元素的并发写入必须(MUST)按元素粒度以最后写入为准(last-write-wins):并发写入按 `(HLC, actorId)` 字典序全序比较(HLC 为事务携带的混合逻辑时钟二元组,见 design D14),取比较结果较大的事务为最终值;每个事务只分配一个 HLC;事务必须(MUST)原子应用,禁止出现半应用状态。

#### Scenario: 双端并发写同一元素

- **WHEN** 端 A 与端 B 几乎同时修改同一元素的位置
- **THEN** 两端最终状态一致,该元素取 `(HLC, actorId)` 比较结果较大的事务的值

#### Scenario: 两端时钟偏斜并发写同一元素

- **WHEN** 端 A 与端 B 的本地时钟存在明显偏斜,两端几乎同时对同一元素写入
- **THEN** 两端按 `(HLC, actorId)` 全序比较,该元素在两端收敛到一致的值

### Requirement: 分键持久化与命名空间存储

画布文档与执行记录必须(MUST)分键存储在浏览器本地存储中(localStorage 或 IndexedDB,见 design D6):画布文档一个键、执行记录一个键;执行记录必须(MUST)设条数上限。存储服务必须(MUST)由成员 A 的画布子系统提供,按命名空间划分读写;B/C 线的记录结构由各线自行持有,存储服务必须(MUST NOT)依赖其内部结构。

#### Scenario: 执行记录条数上限

- **WHEN** 执行记录数量达到配置的条数上限
- **THEN** 存储服务按上限规则移除最早的记录,画布文档不受影响

#### Scenario: 记录结构变更不影响存储服务

- **WHEN** B 或 C 线修改自己执行记录的内部结构
- **THEN** 成员 A 的存储服务无需代码改动,其他命名空间的数据读写不受影响

### Requirement: 画布刷新恢复

画布文档必须(MUST)持久化到浏览器本地存储并在页面刷新后恢复:文档单键存储,带 `schemaVersion`;恢复时按版本校验,损坏或版本无法识别的数据必须(MUST)以空画布兜底并给出提示,不得(MUST NOT)导致画布崩溃或静默丢弃用户数据而无提示。

#### Scenario: 刷新后恢复

- **WHEN** 用户创建若干元素后刷新页面
- **THEN** 画布恢复刷新前的元素集合与状态

#### Scenario: 损坏数据兜底

- **WHEN** 本地存储中的画布数据损坏或携带无法识别的 `schemaVersion`
- **THEN** 页面以空画布启动并显示明确提示,画布保持可用

### Requirement: 无损读取与损坏数据显式报告

存储服务的读取必须(MUST)区分「键不存在」与「键存在但内容无法解析」:命名空间存储服务必须提供不解析内容的原始文本读取入口,键不存在返回 `null`,键存在则原样返回存储中的文本;类型化 JSON 读取入口在内容无法解析时不得(MUST NOT)返回 `null`,必须抛出包含命名空间与键名的解析错误。

画布文档的持久化与恢复必须(MUST)经原始文本入口:文档以自身序列化文本单层存储,恢复时把该文本交给反序列化校验。内容损坏或 `schemaVersion` 无法识别时,恢复链路必须(MUST)以空画布兜底并返回包含可读原因的 `warning`,不得(MUST NOT)把损坏内容当作「存储为空」而静默丢弃。

#### Scenario: 直接写入损坏内容

- **WHEN** 浏览器本地存储中画布文档键的内容被直接写入无法解析为 JSON 的文本,页面随后加载
- **THEN** 画布以空画布启动并显示损坏提示,返回的 `warning` 包含可读的解析错误原因

#### Scenario: 直接写入合法文档文本

- **WHEN** 画布文档键的内容是合法文档 JSON 文本(与保存时的格式一致)
- **THEN** 画布恢复出保存时的元素集合,且不返回 `warning`

#### Scenario: 键不存在

- **WHEN** 存储中没有任何画布文档内容
- **THEN** 恢复链路返回未恢复状态,画布保持初始空文档且不返回 `warning`

#### Scenario: 类型化读取入口遇到损坏内容

- **WHEN** 调用方通过类型化 JSON 读取入口读取一个内容无法解析的键
- **THEN** 该调用抛出包含键名的解析错误,不得返回 `null` 把损坏数据伪装成键不存在

### Requirement: 更新操作补丁字段白名单校验

Store 在执行 `update` 操作时必须（MUST）按目标元素的 `type` 校验补丁（`patch`）顶层字段名，仅允许公共基础字段（`id`、`type`、`position`、`size`、`style`、`sceneId`）及该元素类型合法的专属字段；携带未知字段或跨类型专属字段的 `update` 操作必须（MUST）抛出 `StoreOperationError` 并使整条事务原子回滚。

#### Scenario: 拒绝未知补丁字段注入

- **WHEN** 调用方对 `text` 元素提交包含未知字段（如 `{ unknownField: 123 }` 或 `{ fromId: 'a' }`）的 `update` 事务
- **THEN** `store.applyTransaction` 抛出 `StoreOperationError`
- **AND** 画布文档保持事务前快照不变
