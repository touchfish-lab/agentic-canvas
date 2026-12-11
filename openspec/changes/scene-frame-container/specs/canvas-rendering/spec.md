## ADDED Requirements

### Requirement: Scene Frame 渲染层与导出净化

渲染层必须（MUST）在独立的 `data-layer="scene-frames"` 中按当前场景句柄派生 Frame，Frame 标题栏与「重排」按钮可独立捕获指针，边框与非交互文字不得（MUST NOT）遮挡节点拖拽。`serializeCanvasSvg` 必须（MUST）把该层作为编辑态瞬态层净化，保证 SVG / PNG 导出与悬停、选中、Frame 编辑态完全解耦。

#### Scenario: Frame 不遮挡节点拖拽且导出干净

- **WHEN** 画布显示 Frame 时用户拖动框内节点并导出 SVG
- **THEN** 节点拖拽正常提交位置事务，导出结果不含 Frame 层且节点几何与画布一致
