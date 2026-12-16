## ADDED Requirements

### Requirement: 结构化场景无底板标题自适应画布主题色
结构化场景（`product-mindmap`、`comparison-table` 及无背景图的 `timeline`）直接绘制在画布背景上的主标题与副标题 SHALL 不硬编码深墨色，使其在浅色与深色画布主题下均继承 `canvasTheme.textColor` 保持清晰对比度；`product-mindmap` 参数卡底部结论胶囊高度 SHALL 足以容纳 100 字以内多行结论而不裁切。

#### Scenario: 深色画布渲染对比表与思维导图场景
- **WHEN** 在深色主题下渲染 `product-mindmap` 或 `comparison-table` 场景
- **THEN** 无底板主标题与副标题未硬编码 `#0f172a`，由渲染层按当前 `canvasTheme.textColor` 渲染清晰浅色文字
