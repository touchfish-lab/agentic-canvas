# tool-calling-protocol Specification

## Purpose
定义 provider 无关的工具调用协议:工具以中立 schema(名称、描述、入参 JSON Schema、结果与错误结构)注册进 Tool Registry,Runtime 负责翻译为各模型供应商的调用格式,Agent 侧工具调用经 registry.execute 统一执行。该协议是画布工具、搜索工具等一切 Agent 能力接入的统一入口。

## Requirements

### Requirement: provider 无关的工具描述
每个 Agent 可调用工具必须(MUST)以 provider 无关的中立 schema 描述:工具名、自然语言描述、入参 JSON Schema、执行结果结构与错误结构。工具描述必须(MUST)与任何模型供应商的调用格式解耦,翻译为 OpenAI tools 或 Anthropic tool_use 的职责属于各 Runtime 实现。

#### Scenario: 切换模型供应商
- **WHEN** Runtime 从 OpenAI 兼容实现切换到 Anthropic 实现
- **THEN** Tool Registry 中的全部工具定义零改动,由新 Runtime 完成调用格式翻译

### Requirement: Tool Registry 注册接入
所有工具必须(MUST)通过 Tool Registry 注册接入,对话组件禁止硬编码任何工具逻辑。新增工具必须(MUST)仅需实现工具与注册即可被 Agent 调用。

#### Scenario: 新增工具
- **WHEN** 开发者实现一个新工具并向 Tool Registry 注册
- **THEN** 该工具无需修改对话组件即可被 Agent 发现并调用

### Requirement: 执行层 ID 分配与临时引用
真实元素 `id` 必须(MUST)由工具执行层在执行时分配;模型入参允许携带调用内临时引用(如 `tempId`),执行层必须(MUST)在执行时将其映射为真实 ID。禁止模型直接提供最终元素 ID。

#### Scenario: 创建并连线
- **WHEN** 模型在一次指令中先用临时引用创建元素,再在 `connect_elements` 中引用这些临时 ID
- **THEN** 执行层为创建的元素分配真实 ID,连线正确指向映射后的真实元素

### Requirement: 入参校验
工具执行前必须(MUST)校验入参:非法坐标、空文本、重复 ID、悬挂引用、破坏画布结构的调用必须被拒绝并返回结构化错误信息。校验必须(MUST)在 `registry.execute` 内部执行,任何调用方都经过它。校验失败的错误必须(MUST)以 tool result 形式回传给模型,支持模型自纠。

#### Scenario: 空文本创建被拒绝
- **WHEN** 模型调用 `create_elements` 且入参包含空文本元素
- **THEN** 校验拒绝该调用,返回指明原因的结构化错误,画布状态不变,模型收到可据以修正的 tool result

#### Scenario: 未知工具名
- **WHEN** 模型调用一个未注册的工具名
- **THEN** 执行层以 tool result 错误回传,该错误同时写入执行历史

### Requirement: dry-run 计划产出
Tool Registry 必须(MUST)支持 dry-run 模式:产出该调用将产生的计划改动(计划创建、修改、删除的元素清单)而不实际应用,供执行前确认与预览交互使用。

#### Scenario: 确认前预览
- **WHEN** 用户开启「先确认再执行」模式并发起一次改写指令
- **THEN** 系统以 dry-run 产出计划改动清单展示给用户,画布状态在用户确认前保持不变

### Requirement: 执行产出归因事务与 affectedIds
工具校验通过后,执行结果必须(MUST)作为归因事务写入 store(`origin: 'agent'`),由事务流同时产出 diff 与操作日志。执行结果必须(MUST)携带 `affectedIds`,供对话面板引用定位使用。

#### Scenario: 工具执行后链路完整
- **WHEN** 一次工具调用校验通过并执行
- **THEN** 画布状态更新,操作日志与 diff 从事务流产出,执行结果携带 `affectedIds` 供面板引用,失败路径下画布保持可用并给出错误提示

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

### Requirement: 创建类工具流式参数增量虚影解析
面对流式到达的不完整工具参数 `partialJson`，增量虚影解析器必须（MUST）仅对 `create_elements` 与 `create_scene` 两个创建类工具提取已闭合的元素/节点草稿用于只读预览，对 `update_elements`、`delete_elements` 及其他工具返回空集合；解析过程必须（MUST）容错处理截断字符串、未闭合数组与对象、转义引号与反斜杠以及字符串内的花括号/方括号，不得（MUST NOT）因不完整 JSON 抛出异常，也不得（MUST NOT）绕过既有工具入参校验或提前写入 `CanvasStore`。

#### Scenario: create_elements 分段流式逐个提取元素
- **WHEN** `create_elements` 的 `partialJson` 依次累计到第 1、2、3、4、5 个完整元素对象（即使末尾数组尚未闭合或紧跟半截元素）
- **THEN** 解析器依次稳定返回 1、2、3、4、5 个虚影元素草稿，已完整元素不被后续半截内容破坏

#### Scenario: 截断字符串与转义字符容错
- **WHEN** `partialJson` 包含未闭合字符串、未闭合数组/对象、转义双引号（`\"`）、转义反斜杠（`\\`）或字符串内嵌套的 `{}` / `[]`
- **THEN** 解析器不抛出异常，仅返回此前已完整闭合的元素草稿

#### Scenario: 非创建类工具不产出虚影
- **WHEN** `toolName` 为 `update_elements`、`delete_elements` 或其他非创建类工具
- **THEN** 解析器始终返回空列表，工具校验与执行链路保持不变
