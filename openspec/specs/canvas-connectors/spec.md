# canvas-connectors Specification

## Purpose
画布连接线的创建、锚点与路由。本规格约束从已有元素连接点创建 connector(禁止自连 / 连到 connector)、锚点持久化与端点跟随、圆角正交折线路由与箭头渲染;不定义协同广播与冲突收敛(属 canvas-collaboration)。

## Requirements

### Requirement: 从已有元素创建连接

用户必须（MUST）能从选中的文本/图形连接点拖到另一个文本/图形创建 connector；不得（MUST NOT）允许自连或连接到 connector。

#### Scenario: 连接两个图形
- **WHEN** 用户从图形 A 的右侧连接点拖到图形 B 上松手
- **THEN** 创建一条 `fromId=A`、`toId=B`、`fromAnchor=right` 的 connector，并作为一条用户事务提交

#### Scenario: 空白处松手
- **WHEN** 用户拖到画布空白处松手
- **THEN** 不创建元素，选择状态保持

### Requirement: 锚点持久化与跟随

connector 必须（MUST）保存显式锚点；两端元素移动或缩放后，端点必须（MUST）按锚点重新计算。

#### Scenario: 移动端点元素
- **WHEN** 连接建立后移动图形 B
- **THEN** connector 终点仍贴合 B 的对应锚点

### Requirement: 正交折线渲染

connector 必须（MUST）以圆角正交折线渲染；两端节点包围盒不重叠时，路径不得（MUST NOT）穿过任一节点内部。

#### Scenario: 左右连接
- **WHEN** A 的右锚点连接 B 的左锚点
- **THEN** 连线从 A 右侧向外，经水平/垂直肘点进入 B 左侧，拐角为圆角

### Requirement: 未选中节点悬停引线、目标四向锚点磁吸与端点拖拽重连

`CanvasView` 必须（MUST）在鼠标悬停未选中可连接节点时渲染四向快速引线锚点（`data-role="hover-connection-port"`），允许不预先点击选中直接拖拽建立连线；拖拽新建连线或重连连线靠近目标节点四边锚点（`<= 24px`）时必须（MUST）磁吸锁定对应 `AnchorPosition` 并渲染可视化吸附反馈。单选已有连线时必须（MUST）在起点与终点渲染可拖拽重连手柄（`data-role="connector-reconnect-handle"`），支持改连至其他节点或同一节点的其他侧边锚点（禁止自环）并通过单条原子更新事务落库；所有编辑态锚点与手柄在 SVG / PNG 导出时必须（MUST）被完整剥离。

#### Scenario: 从未选中节点悬停锚点直接引线并磁吸目标侧边后再次拖拽端点重连

- **WHEN** 用户将鼠标悬停在未选中节点 A 上直接按住右侧悬停锚点拖向节点 B 的底部锚点松手，随后选中生成的连线并将终点手柄改拖到节点 C 的左侧锚点
- **THEN** 首次松手即创建 `fromId=A(right) -> toId=B(bottom)` 的连线，二次重连后连线原子更新为 `fromId=A(right) -> toId=C(left)`，执行一次撤销可回退至重连前状态

### Requirement: 无文案连线快捷加标签胶囊与折线几何双击命中

单选无文本的连线时，`CanvasView` 必须（MUST）在折线中点渲染可点击的 `+ 标签` 快捷入口（`data-testid="connector-add-label-btn"`），且在画布 `dblclick` 事件未直接命中连线 DOM 组时必须（MUST）基于点到连线折线段几何距离（`<= 10px`）回退命中并打开行内标签编辑器。

#### Scenario: 点击选中空连线中点胶囊或双击折线段直接编辑连线文案

- **WHEN** 用户选中一条无标签连线并点击中点 `+ 标签` 胶囊（或直接双击连线折线段）输入文案回车
- **THEN** 连线中点弹出对齐的行内文本编辑器，提交后文案持久化写入连线的 `text` 字段并在折线中点渲染标签

### Requirement: 密集正交连线分轨

可用空间足够时，画布 MUST 为同侧汇入或发出的正交边分配独立平行通道并避让相邻标签。

#### Scenario: 六个状态间十条跃迁
- **WHEN** T4、T7、T8 共用同侧锚点且图中有双向跃迁
- **THEN** 三条线的平行主通道间隔至少 12 像素，边标签包围盒两两无交叠

#### Scenario: 给状态跃迁补标签并调整进出方向
- **WHEN** 模型调用 update_elements 同时修改已有连线的 text、fromAnchor 和 toAnchor
- **THEN** 原线的 ID 和两端节点保留，试算、写入和撤回均通过同一画布事务机制
