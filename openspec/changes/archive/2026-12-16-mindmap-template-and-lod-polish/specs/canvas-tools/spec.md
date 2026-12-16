## ADDED Requirements

### Requirement: 自由建图声明式自动布局、自适应尺寸与防重叠
`create_elements` 必须（MUST）支持可选顶层参数 `layout`（`'none' | 'layered-lr' | 'layered-tb' | 'radial' | 'grid'`）、`autoSize`（按文本自动撑开最小可读尺寸）与 `avoidOverlap`（自动推开批内重叠及存量画布元素冲突），并支持连线元素可选 `text`、`fromAnchor`、`toAnchor` 字段。当显式指定非 `'none'` 的 `layout` 时，文本与图形元素可省略 `position` 与 `size`，由布局引擎在逻辑画布安全区内确定性计算互不重叠的坐标与尺寸；未指定 `layout` 时必须（MUST）保持既有精确坐标与必填校验契约不变。

#### Scenario: 自由架构图声明 layered-lr 自动排版零重叠
- **WHEN** 模型调用 `create_elements` 传入 `layout: 'layered-lr'`、若干省略 `position`/`size` 的混合形状节点（含 `rectangle`/`diamond`/`circle`）与带 `text` 标签的连线
- **THEN** 工具在安全区内自动按文本测算尺寸并按拓扑层级从左到右排布，所有节点互不重叠，以单条归因事务原子落库

#### Scenario: 手写坐标开启 avoidOverlap 自动避让重叠
- **WHEN** 模型调用 `create_elements` 传入 `avoidOverlap: true` 且两个图形初始坐标重叠
- **THEN** 工具在写入前自动推开重叠节点并保持在安全区内，不产生重叠遮挡
