# agent-panel 规格增量

## Purpose

用户与 Agent 协作的最小交互面:发起自然语言指令、看到 Agent 的回复与工具执行过程,建立「人下指令、Agent 改画布」的可感知闭环(M1 为 Mock 模式)。

## ADDED Requirements

### Requirement: 指令发起与消息流
对话面板必须(SHALL)提供输入框供用户发起自然语言指令,并以消息流展示用户指令与 Agent 回复(文本回复流式呈现)。一条用户消息即一条用户指令,发起时生成新的 episode(见 agent-runtime 规格)。

#### Scenario: Mock 对话往返
- **WHEN** 用户在 Mock 模式下发送一条指令
- **THEN** 消息流出现该指令与 Mock Agent 的脚本化回复

### Requirement: 工具执行记录展示
Agent 每次工具调用必须(MUST)在面板中以执行记录形式可见:工具名、入参摘要、执行结果(成功含影响摘要、失败含错误信息)。记录与 episode 关联,同一条指令的多次工具执行归为一组。

#### Scenario: 首工具执行留痕
- **WHEN** Mock Agent 脚本触发一次 `create_elements` 调用
- **THEN** 面板出现该调用的执行记录,含工具名与执行结果

### Requirement: 回复引用元素定位
Agent 回复或执行记录引用具体元素时(affectedIds),用户点击引用必须(MUST)触发画布定位高亮(联动 store 的 highlight/focus 瞬态)。

#### Scenario: 点击执行记录定位元素
- **WHEN** 用户点击一条执行记录中的元素引用
- **THEN** 画布高亮对应元素

### Requirement: Mock 模式装配
面板必须(MUST)通过组装层注入的 Runtime 实例工作,M1 默认装配 Mock 实现;面板代码不得(MUST NOT)依赖具体 Runtime 实现的内部结构(可替换性见 agent-runtime 规格)。

#### Scenario: 面板对 Runtime 无感知
- **WHEN** 组装层将 Runtime 从 Mock 切换为其他实现
- **THEN** 面板代码零改动
