## ADDED Requirements

### Requirement: 远景 LOD 约束场景内密集文本包围盒
当视口处于远景 LOD（`scale < 0.35`）时，属于结构化场景的 `TextElement`（`sceneId` 非空）SHALL 保持 `labelScale = 1` 并约束在节点框内，避免密集参数卡与表格行文字放大溢出相互重叠；自由独立 `TextElement` 维持既有远景放大补偿。

#### Scenario: 低缩放下渲染场景内文本元素
- **WHEN** `scale = 0.27`（`lod === 'far'`）且文本元素携带 `sceneId`
- **THEN** 其 `<foreignObject>` 的 `data-lod-scale` 为 `1` 且宽高不超过元素自身尺寸

### Requirement: 流式生长虚影文字严格裁剪在占位框内
流式生长虚影节点渲染文字时 SHALL 按虚影框宽度估算截断长度并通过 SVG `<clipPath>` 裁剪在虚线占位框内部。

#### Scenario: 窄虚影框渲染长文本
- **WHEN** 宽度为 `100` 的流式虚影节点携带 24 字长文案
- **THEN** 文本按框宽提前截断并绑定 `<clipPath>`，不横向溢出虚线框

### Requirement: 画布场景框提供直达场景编辑器的编辑按钮
当 `SceneFrameLayer` 传入 `onEditScene` 时，SHALL 在场景标题栏「重排」按钮左侧展示「编辑」按钮（`data-testid="scene-frame-edit"`），点击后触发 `onEditScene(sceneId)` 打开结构化场景编辑器。

#### Scenario: 点击场景框标题栏编辑按钮
- **WHEN** 用户点击画布场景框标题栏的「编辑」按钮
- **THEN** 触发 `onEditScene(scene.id)` 且不触发画布拖拽或重排
