## ADDED Requirements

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
