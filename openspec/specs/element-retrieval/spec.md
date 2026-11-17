# element-retrieval Specification

## Purpose

定义元素检索契约:只读工具 search_elements 按关键词匹配元素文本与 scene spec,返回真实元素 ID 与摘要,不产生任何事务。供 Agent 与用户在修改前定位目标元素。

## Requirements

### Requirement: 关键词元素检索

系统必须（MUST）提供只读 `search_elements` 工具，按关键词匹配元素文本与 scene spec，返回真实元素 ID。

#### Scenario: 查找时间线

- **WHEN** 用户问“哪些元素和时间线有关”
- **THEN** 模型可调用 search_elements，返回 scene 元素 ID 与摘要，不产生事务
