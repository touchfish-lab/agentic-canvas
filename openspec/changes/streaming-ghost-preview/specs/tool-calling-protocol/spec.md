## ADDED Requirements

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
