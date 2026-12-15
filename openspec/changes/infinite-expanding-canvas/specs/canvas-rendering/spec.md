## ADDED Requirements

### Requirement: 画布表面随内容四向自动扩张
画布渲染层与工作台容器必须（MUST）根据文档内容实时计算画布世界表面 `canvasSurface`：默认保底 `{ x: 0, y: 0, width: 1200, height: 800 }`，当任意可见元素接近或超出默认边界（包括向右、向下或进入负坐标）时，画布表面、`<svg viewBox>` 与底纹背景必须（MUST）自动向对应方向平滑扩张并保留留白，确保所有元素完整可见、点击拖拽与行内编辑器坐标精确映射，且 SVG/PNG 导出完整包含扩张区域。

#### Scenario: 元素超出 1200×800 或位于负坐标时画布自动扩张
- **WHEN** 文档包含位于 `x = 1800, y = 960` 或负坐标 `x = -200` 的元素
- **THEN** `computeCanvasSurfaceBounds` 返回包含全部元素与留白的扩张边界，`CanvasView` 同步更新 `viewBox` 与背景覆盖，元素不被裁切

#### Scenario: 全部元素位于默认安全区内时保持 1200×800
- **WHEN** 文档为空或全部元素位于 `[40..1160] × [40..760]` 内
- **THEN** `computeCanvasSurfaceBounds` 精确返回 `{ x: 0, y: 0, width: 1200, height: 800 }`
