## MODIFIED Requirements

### Requirement: 离线纯规则画布结构体检

规则引擎 `inspectCanvasDocument` 必须（MUST）仅依赖 `CanvasDocument` 与几何纯函数即可在本地离线运行，能够检测孤立节点（`isolated-node`）、重复内容（`duplicate-content`）、层级与流向混乱（`hierarchy-disorder`）、重叠遮挡（`overlapping-elements`）与空白图形（`unnamed-shape`），全部五项规则必须（MUST）严格隔离 `sceneId` 不为空的受控模板子元素与场景内部连线，确保 `comparison-table` 多列同值单元格、`editorial-poster` 背景图叠加与模板卡片零误报；检出 `hierarchy-disorder` 时返回 `elementIds` 包含涉及的自由节点 ID 与异常连线 ID。

#### Scenario: 检出孤立节点、重叠、重复内容、流向混乱与空白图形
- **WHEN** 画布中同时存在未连线图形、交集超 30% 的自由节点、重复文本节点、逆向或双向环路连线以及空白图形
- **THEN** `inspectCanvasDocument` 返回包含全部五类 `kind` 的诊断条目，每条携带准确 `elementIds` 与推荐工具名，且评分低于 100

#### Scenario: 对受控场景内部元素零误报
- **WHEN** 画布仅包含通过 `create_scene` 生成的 `editorial-poster`（含全幅背景图与前景文本叠加）或包含相同状态文案单元格的 `comparison-table`
- **THEN** `inspectCanvasDocument` 返回 100 分且不产出 `overlapping-elements`、`isolated-node`、`duplicate-content` 或 `hierarchy-disorder` 误报警示

#### Scenario: 没有连线的便签墙

- **WHEN** 没有连线的便签墙包含分区底框、两张交叠便签及空白卡片，创作宽限已结束
- **THEN** 系统 MUST 保留同层遮挡和空白告警，不将分区与便签的包含关系视为遮挡，不要求为每张便签添加连线。
