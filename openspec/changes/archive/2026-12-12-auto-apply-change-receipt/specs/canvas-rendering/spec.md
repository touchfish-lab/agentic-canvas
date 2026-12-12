## ADDED Requirements

### Requirement: 改动回执描边发光层与原地删除红框层

`CanvasView` 必须（MUST）提供独立于真实元素层的改动回执瞬态发光层（`<g data-layer="change-receipt-glow" pointerEvents="none">`），分别以绿色描边标记新增元素、橙色描边标记修改元素、红色虚线轮廓标记原位被删区域并在约 3 秒内淡出；`serializeCanvasSvg` 必须（MUST）在独立 SVG / PNG 导出时剔除该瞬态层。`CanvasView` 的 `data-layer="dry-run-preview"` 层必须（MUST）精简为仅服务批量删除保护，为所有待删非连线元素渲染单一并集红色虚线包围框。

#### Scenario: 导出 SVG 自动剔除改动回执发光层

- **WHEN** 画布存在 `data-layer="change-receipt-glow"` 发光节点时执行独立 SVG 导出
- **THEN** 导出结果不包含 `data-layer="change-receipt-glow"` 层

#### Scenario: 批量删除预览仅渲染待删非连线元素并集红框

- **WHEN** `plannedPreview` 包含 3 个待删图形与 2 条级联连线
- **THEN** `data-layer="dry-run-preview"` 仅渲染覆盖 3 个待删图形的单一并集红色虚线矩形，不渲染新增或修改预览框
