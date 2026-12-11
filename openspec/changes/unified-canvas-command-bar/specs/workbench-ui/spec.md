## ADDED Requirements

### Requirement: 选区工具条聚焦统一指令栏且不再渲染独立就地 AI 气泡
选中元素上下文浮动工具条（`SelectionToolbar`）MUST 移除独立的「就地 AI 微调」面板与输入框（`selection-inline-ai-*`），工具条上的 AI 按钮 MUST 改为聚焦画布统一指令栏（`CanvasCommandBar`），由指令栏承接选区 Chip 与快捷微调胶囊。

#### Scenario: 点击选区工具条 AI 按钮聚焦统一指令栏
- **WHEN** 用户在画布上选中节点并点击选区工具条上的 AI 按钮
- **THEN** DOM 中不存在独立就地 AI 微调气泡，焦点落入画布底部统一指令栏的输入框，且该指令栏已携带所选节点的选区 Chip 与快捷动作胶囊

### Requirement: 内置含逻辑漏洞的订单状态流示例
`src/app/templates.ts` MUST 提供 `createFlawedOrderFlowSample()` 构造订单状态流示例（待支付 → 已支付 → 已发货 → 已完成 / 已取消），并以 `origin: 'user'` 事务写入画布后适配视口；该示例经 `analyzeCanvasHealth(document)` 分析后 MUST 同时包含 `isolated-node`、`overlapping-nodes`、`empty-shape` 三类问题。

#### Scenario: 通过破冰卡「打开示例」载入含逻辑漏洞的订单状态流
- **WHEN** 用户在空画布破冰卡点击「打开示例：含逻辑漏洞的订单状态流」
- **THEN** 示例订单状态流以 `origin: 'user'` 事务写入画布并适配视口，破冰卡切换为底部常驻指令栏，且 `analyzeCanvasHealth(document)` 的 issues 同时包含 `isolated-node`、`overlapping-nodes`、`empty-shape`

### Requirement: 选区工具条按两级收纳优先级收进「更多」且弹层动作可达

当画布舞台宽度放不下完整工具条时，工作区必须（MUST）按固定优先级把动作收进「更多」弹层，而不得（MUST NOT）压缩文字：先收 6 个快速换色色板（等级 `1`）；仍放不下时再收排布（水平居中 / 垂直居中）、复制与操作日志（等级 `2`，弹层含 8 项）。「已选 N」计数、删除与「问 AI」（聚焦底部统一指令栏）必须（MUST）始终留在工具条上，不得被收纳。舞台变宽后必须（MUST）恢复内联并移除「更多」入口。收纳等级以 `data-collapse-level`（`0` 至 `2`）暴露。弹层支持鼠标与键盘（`Esc` / 方向键 / `Home` / `End`）交互且不滚动画布舞台。

#### Scenario: 舞台收窄依次进入等级 1 与等级 2，放宽后恢复等级 0

- **WHEN** 窗口在右侧抽屉展开时分别缩窄至 `760px`（等级 `1`）与 `660px`（等级 `2`），随后收起抽屉或放宽窗口
- **THEN** 等级 `1` 先将 6 个色板收进「更多」，等级 `2` 将色板、复制与操作日志共 8 项收进「更多」，工具条始终保留计数、删除与「问 AI」；放宽后回到等级 `0`

#### Scenario: 从「更多」弹层触发换色、复制、查看日志与键盘导航

- **WHEN** 工具条处于收纳态，用户通过「更多」弹层执行换色、复制、查看操作日志，或使用 `Esc` / 方向键 / `Home` / `End` 导航
- **THEN** 各项动作正常生效、弹层收起且焦点回到「更多」入口，且键盘操作不滚动画布舞台

## REMOVED Requirements

### Requirement: 宽度不足时按既定优先级收进「更多」
**Reason**: 独立「就地微调」气泡已于 `#192` 合并入底部统一指令栏，原需求中的第 3 级收纳（`data-collapse-level="3"` 与最后才收「就地微调」）已不复存在。
**Migration**: 由新增需求「选区工具条按两级收纳优先级收进「更多」且弹层动作可达」（等级 `0` 至 `2`）替代。

### Requirement: 收进「更多」的动作仍可点到
**Reason**: 原需求包含已下线的「从『更多』里打开就地微调气泡（`selection-inline-ai-toggle`）」场景。
**Migration**: 保留的换色、排布、复制、查看操作日志与键盘无障碍交互已合并至「选区工具条按两级收纳优先级收进「更多」且弹层动作可达」。

### Requirement: 专注无界模式与选中节点就地 AI 微调
**Reason**: 统一画布指令栏重构（`#192`）取消了选区工具条旁独立的就地 AI 微调气泡，将选区局部微调统一合并到画布底部的 `CanvasCommandBar`（避免双 AI 输入入口）。
**Migration**: 选中节点后在统一画布指令栏直接使用自动带入的选区 Chip 与快捷微调胶囊；专注无界模式本身保持不变。

### Requirement: 就地微调入口在 Mock 模式下提示只有固定效果
**Reason**: 独立就地 AI 微调气泡与面板已随 `#192` 合并至统一画布指令栏。
**Migration**: 选区快捷微调胶囊迁移至统一指令栏，离线 Mock 模式下的实际执行边界与回复说明由 Mock 规划器保持一致。
