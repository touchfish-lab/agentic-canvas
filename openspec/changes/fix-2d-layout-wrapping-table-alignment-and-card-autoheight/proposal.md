## Why

#337 的清单、行程和看板在没有连线时会集中到单层，长时间轴也会超出可读范围。表格缺少列数约束，提示文字与表头会改变后续单元格的列序号。多行文字需要根据更新后的内容调整高度。

## What Changes

- 按测量尺寸选择自动网格行列数，分层布局内折行过多的同级节点，长链与长路线保留阅读次序。
- `create_elements` 的 `grid` 支持显式 `columns`。提示条独立排版，表格和泳道分别按固定列数和行头契约布局。
- 补全多行文本更新的高度测量，引导模型保留原文信息量。

## Capabilities

### New Capabilities

- `compact-card-layout`: 自由建图的二维排版、表头间距与多行更新。

### Modified Capabilities

无。

## Impact

涉及 `src/tools/builtin` 的自由创建与更新、`src/canvas/layout` 的领域布局、`src/agent/context/render.ts` 与集成测试。保持手写坐标、公共类型和主题不变。独立时序图原语与后续增量编辑不在本次范围内。
