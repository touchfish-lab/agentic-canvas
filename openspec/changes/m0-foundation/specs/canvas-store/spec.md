# canvas-store 规格增量

## ADDED Requirements

### Requirement: 事务是唯一写入路径
画布状态的写入必须(MUST)且只能通过事务 API 完成:一次事务包含一组操作(batch 形态)与必填的 `origin`(`'user' | 'agent'`)、`actorId`、`episode` 字段。任何绕过事务 API 的状态修改途径必须(MUST)被类型系统或运行时阻止。

#### Scenario: 缺失归因字段的写入被拒绝
- **WHEN** 调用方提交一个缺少 `origin`、`actorId` 或 `episode` 的事务
- **THEN** store 拒绝该事务并抛出错误,画布状态保持不变

#### Scenario: Agent 写入被归因
- **WHEN** Agent 通过工具调用产生一次画布改写
- **THEN** 对应事务的 `origin` 为 `'agent'`,`actorId` 标识 Agent,该归因可在日志与渲染中区分

### Requirement: 事务原子性
一个事务内的全部操作必须(MUST)整体成功或整体失败:任一操作失败时,事务内已执行的操作必须(MUST)回滚,画布状态保持事务前的值。

#### Scenario: 事务中途失败
- **WHEN** 一个包含两个操作的事务在第二个操作上校验失败
- **THEN** 第一个操作的效果不生效,画布状态与事务提交前一致,调用方收到整体失败的结果

### Requirement: 结构不变量检查
store 必须在(MUST)每次事务提交前执行结构不变量检查:元素引用必须存在、connector 两端必须有效。检查失败的写入必须被拒绝,保证任何 bug 路径都无法把画布写进不可恢复状态。

#### Scenario: 悬挂引用被拒绝
- **WHEN** 一个事务试图写入引用不存在元素的 connector
- **THEN** store 拒绝该事务并返回结构校验错误

### Requirement: 快照读取与事件订阅
store 必须(MUST)提供画布快照的同步读取接口与状态变更的事件订阅接口。事务提交后,订阅者必须(MUST)收到包含该事务信息的事件。

#### Scenario: 订阅者收到变更事件
- **WHEN** 一个事务被提交进 store
- **THEN** 已注册的订阅者收到包含该事务内容与归因信息的事件,快照读取返回更新后的状态

### Requirement: highlight 与 focus 瞬态状态
store 必须(MUST)提供 `highlight` 与 `focus` 瞬态状态,用于对话面板引用元素后定位高亮画布元素。瞬态状态不进入持久化数据。

#### Scenario: 面板引用定位
- **WHEN** 用户在对话面板点击一条引用了特定元素的回复
- **THEN** store 的瞬态状态标记该元素为高亮,画布渲染层将其定位并高亮显示

### Requirement: 撤销语义
撤销必须(MUST)以事务为粒度:按事务内被改元素执行逆向 patch(删除事务新建的元素、恢复事务删除的元素、被修改的元素恢复到事务前状态),撤销粒度为一条用户指令下的整段执行(episode)。撤销本身必须(MUST)作为一条广播事务提交,所有协同端一致回退。被撤销的执行必须在(MUST)执行历史中标记。撤销必须(MUST)保留用户在目标事务之后对其他元素的全部编辑。

#### Scenario: 撤销 Agent 改写保留用户编辑
- **WHEN** Agent 通过一个事务创建了元素 X,随后用户手动移动了元素 Y,然后用户请求撤销 Agent 最近一次改写
- **THEN** 元素 X 被移除,元素 Y 的位置保持用户移动后的值,执行历史中该 Agent 执行被标记为已撤销

#### Scenario: 撤销在全端一致
- **WHEN** 协同模式下端 A 提交一条撤销事务
- **THEN** 其他端应用同一逆向 patch,画布状态与端 A 一致

### Requirement: 元素级 last-write-wins 冲突策略
协同模式下,不同端对同一元素的并发写入必须(MUST)按元素粒度以最后写入为准(last-write-wins);事务必须(MUST)原子应用,禁止出现半应用状态。

#### Scenario: 双端并发写同一元素
- **WHEN** 端 A 与端 B 几乎同时修改同一元素的位置
- **THEN** 两端最终状态一致,该元素取时间上最后提交的写入值
