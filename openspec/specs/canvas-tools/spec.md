# canvas-tools Specification

## Purpose

定义画布批量修改工具的契约:支持批量更新已有元素、批量删除并级联清理连线引用;dry-run 模式校验参数但不写画布。所有操作经 Tool Registry 统一执行,以事务落盘、可追溯可撤销。

## Requirements

### Requirement: 批量更新已有元素

系统必须（MUST）提供 `update_elements`，按真实 elementId 批量更新位置、尺寸、文本、图形种类和样式；每个 update 至少提供一个 patch 字段；所有 update 必须在一条归因事务中原子应用。

#### Scenario: 更新文本与位置
- **WHEN** 调用 `update_elements` 更新现有文本元素的 text 与 position
- **THEN** 元素 ID 不变，文本与位置更新，画布元素数不增加

#### Scenario: 不存在的 elementId
- **WHEN** updates 引用当前文档不存在的 elementId
- **THEN** 返回 `invalid_params` 与 JSON Pointer，画布不改变

### Requirement: 批量删除与级联

系统必须（MUST）提供 `delete_elements`，按真实 elementId 删除元素；删除节点时 store 必须（MUST）级联删除相关连线；dryRun 的 deletes 必须与执行后的级联 affectedIds 一致。

#### Scenario: 删除节点
- **WHEN** 删除一个被连线引用的节点
- **THEN** 节点与相关连线一起删除，不留下悬挂引用

### Requirement: dry-run 不写画布

工具 dryRun 必须（MUST）执行与 execute 相同的结构/语义校验，返回计划但不得（MUST NOT）写 store 或产生事务。

#### Scenario: 删除 dry-run
- **WHEN** 对含连线的节点调用 delete_elements dryRun
- **THEN** 返回节点与级联连线的删除计划，画布状态不变

### Requirement: 连接画布已有元素

系统必须（MUST）提供 `connect_elements` 工具，按画布中已有的真实 `fromId` 与 `toId` 批量创建 `connector`；只允许连接可见节点（`text`、`shape`、`image`），禁止自环、悬挂引用、指向 `connector` 或 `scene` 以及重复冗余连线；未显式指定锚点时按两端元素中心相对方向自动推导四向正交锚点；所有连线必须（MUST）作为一条归因事务原子写入，`dryRun` 共享校验并产出创建计划而不修改画布。

#### Scenario: 自动推导正交锚点连接两个图形
- **WHEN** 调用 `connect_elements` 连接横向排列的节点 A 与节点 B 且未传锚点参数
- **THEN** 产出一条包含单个 `connector` 创建操作的事务，起点锚点推导为 `right`、终点锚点推导为 `left`，`affectedIds` 返回新建连线真实 ID

#### Scenario: 拒绝自环与非法目标类型
- **WHEN** `connections` 中存在 `fromId === toId`、引用不存在 ID 或指向 `connector`/`scene`
- **THEN** 返回 `invalid_params` 与出错条目 JSON Pointer，整批请求均不写入画布

#### Scenario: connect_elements dry-run 不修改画布
- **WHEN** 对合法连接请求调用 `registry.dryRun`
- **THEN** 返回包含预创建连线信息的 `PlannedChanges.creates`，画布文档与事务记录保持不变

### Requirement: analyze_reference 工具在 dryRun 与 execute 阶段须保持一致的 URL 协议校验
`src/tools/builtin/analyze-reference.ts` 的 `dryRun` 与 `execute` MUST 使用相同的 `http(s)` URL 校验规则，对空字符串或非 `http(s)` 协议（如 `javascript:`、`file:`）统一返回 `code: 'invalid_params'`、`path: '/imageUrl'`；其离线单元测试须覆盖全部执行、降级、错误与预览分支（分支覆盖率 `100%`）。

#### Scenario: dryRun 阶段传入非 http(s) URL
- **WHEN** 调用 `analyzeReferenceHandler.dryRun` 且 `imageUrl` 为 `file:///etc/passwd` 或 `javascript:alert(1)`
- **THEN** 返回 `{ kind: 'error', error: { ok: false, code: 'invalid_params', path: '/imageUrl', ... } }`，而非放行为可执行计划

### Requirement: 自由建图声明式自动布局、自适应尺寸与防重叠
`create_elements` 必须（MUST）支持可选顶层参数 `layout`（`'none' | 'layered-lr' | 'layered-tb' | 'radial' | 'grid'`）、`autoSize`（按文本自动撑开最小可读尺寸）与 `avoidOverlap`（自动推开批内重叠及存量画布元素冲突），并支持连线元素可选 `text`、`fromAnchor`、`toAnchor` 字段。当显式指定非 `'none'` 的 `layout` 时，文本与图形元素可省略 `position` 与 `size`，由布局引擎在逻辑画布安全区内确定性计算互不重叠的坐标与尺寸；未指定 `layout` 时必须（MUST）保持既有精确坐标与必填校验契约不变。

#### Scenario: 自由架构图声明 layered-lr 自动排版零重叠
- **WHEN** 模型调用 `create_elements` 传入 `layout: 'layered-lr'`、若干省略 `position`/`size` 的混合形状节点（含 `rectangle`/`diamond`/`circle`）与带 `text` 标签的连线
- **THEN** 工具在安全区内自动按文本测算尺寸并按拓扑层级从左到右排布，所有节点互不重叠，以单条归因事务原子落库

#### Scenario: 手写坐标开启 avoidOverlap 自动避让重叠
- **WHEN** 模型调用 `create_elements` 传入 `avoidOverlap: true` 且两个图形初始坐标重叠
- **THEN** 工具在写入前自动推开重叠节点并保持在安全区内，不产生重叠遮挡
