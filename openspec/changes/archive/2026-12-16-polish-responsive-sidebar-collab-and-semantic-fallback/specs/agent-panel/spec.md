## ADDED Requirements

### Requirement: 内置工具执行记录全量中文名称映射
`formatToolDisplayName` SHALL 为 `inspect_canvas`、`research_brief`、`environment_image` 等内置工具返回清晰中文展示名称，避免在执行记录中裸露英文标识符。

#### Scenario: 格式化 inspect_canvas 工具名
- **WHEN** 调用 `formatToolDisplayName('inspect_canvas')`
- **THEN** 返回中文名称「检查画布」
