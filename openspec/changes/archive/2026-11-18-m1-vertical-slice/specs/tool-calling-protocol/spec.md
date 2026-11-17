# tool-calling-protocol 规格增量

## ADDED Requirements

### Requirement: 内置工具 create_elements
Tool Registry 必须(MUST)提供内置工具 `create_elements`:按入参批量创建文本、图形或连线元素。工具执行必须(MUST)遵守:

- 模型入参中的 `tempId`(调用内临时引用)由执行层映射为执行时分配的真实元素 ID,禁止模型提供最终 ID;
- 全部元素构成**一条**归因事务写入 store(`origin: 'agent'`),整体成功或整体失败;
- 成功结果必须(MUST)携带 `affectedIds`(新建元素的真实 ID)与已应用事务;
- 入参校验失败(空文本、非法坐标、重复 ID、悬挂的连线引用、未知字段)必须(MUST)拒绝整个调用并返回结构化错误(含出错位置),画布状态不变。

#### Scenario: 批量创建文本与连线
- **WHEN** 模型调用 `create_elements` 入参为两个文本元素与一条连线,连线以 `tempId` 引用同批创建的元素
- **THEN** 三个元素以一条事务写入,真实 ID 由执行层分配,连线两端正确解析,`affectedIds` 含三个真实 ID

#### Scenario: 空文本被拒绝
- **WHEN** 入参包含文本为空白的一个文本元素
- **THEN** 整个调用被拒绝,返回指明 `/elements/N/text` 位置的结构化错误,画布无任何变化

### Requirement: 注册表运行时行为
Tool Registry 实现必须(MUST):重名注册被拒绝;`execute` 内部依次执行入参 schema 校验、语义校验(tempId/引用存在性)、工具处理器;未注册工具名返回 `unknown_tool` 结构化错误。`dryRun` 产出与 `execute` 相同校验下的计划改动清单,不写入 store。

#### Scenario: dry-run 不落库
- **WHEN** 对一个合法 `create_elements` 调用执行 dry-run
- **THEN** 返回计划创建的元素清单(含预分配真实 ID),store 状态与调用前一致

#### Scenario: 幂等校验路径
- **WHEN** 任意调用方(面板、测试、Runtime)以相同入参调用 `execute`
- **THEN** 校验与执行路径完全一致,不存在绕过校验的入口

### Requirement: 首工具端到端链路
M1 必须(MUST)以自动化测试打穿首工具完整链路:指令(Mock 脚本)→ Runtime 发出工具调用 → registry 校验执行 → store 事务写入 → 订阅者收到事件 → 执行记录出现。该链路测试必须(MUST)进入 CI。

#### Scenario: 端到端用例
- **WHEN** CI 运行首工具端到端测试
- **THEN** 从 Mock 指令到 store 状态断言与执行记录断言全部通过
