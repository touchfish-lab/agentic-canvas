# canvas-rule-engine Specification

## Purpose

定义离线纯规则画布结构健康检测引擎与只读体检工具 `inspect_canvas` 的行为规范，支持检测孤立节点、重叠遮挡、连线流向异常、重复文案与空白图形，并隔离受控场景内部模板子元素避免误报。

## Requirements

### Requirement: 离线纯规则画布结构体检

规则引擎 `inspectCanvasDocument` 必须（MUST）仅依赖 `CanvasDocument` 与几何纯函数即可在本地离线运行，能够检测孤立节点（`isolated-node`）、重复内容（`duplicate-content`）、层级与流向混乱（`hierarchy-disorder`）、重叠遮挡（`overlapping-elements`）与空白图形（`unnamed-shape`），且不得（MUST NOT）将同一 `sceneId` 内的合法海报或表格子元素误报为重叠遮挡或孤立节点。

#### Scenario: 检出孤立节点、重叠、重复内容、流向混乱与空白图形
- **WHEN** 画布中同时存在未连线图形、交集超 30% 的自由节点、重复文本节点、逆向或双向环路连线以及空白图形
- **THEN** `inspectCanvasDocument` 返回包含全部五类 `kind` 的诊断条目，每条携带准确 `elementIds` 与推荐工具名，且评分低于 100

#### Scenario: 对受控场景内部元素零误报
- **WHEN** 画布仅包含通过 `create_scene` 生成的 `editorial-poster`（含全幅背景图与前景文本叠加）或 `comparison-table`
- **THEN** `inspectCanvasDocument` 不产出 `overlapping-elements` 或 `isolated-node` 误报警示

### Requirement: 只读诊断工具 inspect_canvas

系统必须（MUST）通过 `ToolRegistry` 暴露只读工具 `inspect_canvas`，支持可选 `categories` 过滤并返回结构化体检结果与中文摘要；执行与 `dryRun` 均不得（MUST NOT）产生画布写入事务。

#### Scenario: 经注册表调用 inspect_canvas
- **WHEN** 通过 `registry.execute` 调用 `inspect_canvas`
- **THEN** 返回 `ok: true`、结构化 `output` 与摘要文本，且 `store` 事务记录不增加
