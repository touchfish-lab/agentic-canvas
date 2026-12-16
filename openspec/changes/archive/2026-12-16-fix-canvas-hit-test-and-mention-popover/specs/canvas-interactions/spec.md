## ADDED Requirements

### Requirement: 双击与右键点击图形具备几何坐标命中回退
当用户在画布上双击或右键点击可见图形区域但事件 `target` 未直接位于 `[data-element-id]` 子树内时，交互层 SHALL 按画布坐标回退命中对应元素并触发元素编辑或元素右键菜单，而不是误判为空白画布操作。

#### Scenario: 双击事件落在图形坐标但 target 为背景/覆盖层
- **WHEN** 画布存在位于 `(100, 100, 140x80)` 的矩形，双击事件落在 `(160, 140)` 且 `event.target` 为背景矩形
- **THEN** 触发 `onElementDoubleClick` 编辑该矩形文字，而不调用 `onCanvasDoubleClick` 新建文本

#### Scenario: 拖拽元素时关闭已打开的行内编辑框
- **WHEN** 画布正处于行内文字/连线标签编辑态且用户拖动其他元素
- **THEN** 行内编辑框自动收起，不滞留浮空在旧位置
