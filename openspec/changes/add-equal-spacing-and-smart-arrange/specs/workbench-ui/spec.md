## ADDED Requirements

### Requirement: 多选上下文工具条智能排版弹出面板

当选区包含 2 个及以上可移动节点时，`SelectionToolbar` 必须（MUST）在保持单行布局与响应式收纳契约的前提下提供「排版」弹出开关（`data-testid="selection-layout-toggle"`），点击后展开智能排版面板（`data-testid="selection-layout-popover"`），分组提供六向对齐、横纵等距分布（选区 `< 3` 时禁用并提示）、尺寸统一（等宽 / 等高 / 等尺寸）与一键整理（横向成行 / 纵向成列 / 紧凑网格），支持 `Escape` 与外部点击收起。

#### Scenario: 从顶部浮动工具条打开排版面板完成对齐与网格整理

- **WHEN** 用户在画布框选多个节点并点击浮动工具条上的 `selection-layout-toggle`
- **THEN** 工具条下方弹出 `selection-layout-popover` 分组面板，点击任一排版动作立即更新选中节点几何位置或尺寸，按 `Escape` 收起面板且不清空当前画布选区
