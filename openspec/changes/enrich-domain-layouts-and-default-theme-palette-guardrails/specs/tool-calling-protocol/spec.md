## MODIFIED Requirements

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

#### Scenario: 领域布局试算及执行

- **WHEN** 使用 bracket、roadmap 或 swimlane 布局创建结构化图表
- **THEN** 试算与执行必须（MUST）遵守相同校验。晋级树和路线图缺省连线时自动补边并避开本轮已绑定的临时 ID，泳道各行对齐阶段列头。

#### Scenario: 推荐路径中的节点引用无效
- **WHEN** `highlightPath` 的某一项引用本批未创建的临时 ID、显式连线或自动生成的连线
- **THEN** 试算和执行均必须（MUST）在分配真实 ID 前拒绝调用，返回出错的 `/highlightPath/N`，原画布和临时映射保持不变。更正引用后可用原临时 ID 重试。
