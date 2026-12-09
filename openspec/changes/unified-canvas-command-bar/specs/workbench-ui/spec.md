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

## REMOVED Requirements

### Requirement: 专注无界模式与选中节点就地 AI 微调
**Reason**: 统一画布指令栏重构（`#192`）取消了选区工具条旁独立的就地 AI 微调气泡，将选区局部微调统一合并到画布底部的 `CanvasCommandBar`（避免双 AI 输入入口）。
**Migration**: 选中节点后在统一画布指令栏直接使用自动带入的选区 Chip 与快捷微调胶囊；专注无界模式本身保持不变。

### Requirement: 就地微调入口在 Mock 模式下提示只有固定效果
**Reason**: 独立就地 AI 微调气泡与面板已随 `#192` 合并至统一画布指令栏。
**Migration**: 选区快捷微调胶囊迁移至统一指令栏，离线 Mock 模式下的实际执行边界与回复说明由 Mock 规划器保持一致。
