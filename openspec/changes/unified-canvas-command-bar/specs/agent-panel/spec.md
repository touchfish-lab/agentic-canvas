## MODIFIED Requirements

### Requirement: 指令发起与消息流
全屏对话视图的对话面板与画布统一指令栏（CanvasCommandBar）必须（SHALL）提供输入框供用户发起自然语言指令，右侧「对话与审计」抽屉中的 `AgentPanel`（`variant="sidebar"`）只读展示对话与执行历史；对话面板必须以消息流展示用户指令与 Agent 回复（文本回复流式呈现）。一条用户消息即一条用户指令，发起时生成新的 episode（见 agent-runtime 规格）。

#### Scenario: Mock 对话往返
- **WHEN** 用户在 Mock 模式下发送一条指令
- **THEN** 消息流出现该指令与 Mock Agent 的脚本化回复

## ADDED Requirements

### Requirement: 统一画布指令栏作为全应用唯一 Agent 主输入
画布工作台 MUST 通过独立组件 `CanvasCommandBar` 挂载到 `WorkbenchShell` 的 `commandBar` 插槽，作为全应用唯一的 Agent 文本输入入口；右侧「对话与审计」抽屉中的 `AgentPanel`（`variant="sidebar"`）MUST 去掉输入区并仅只读展示对话与执行历史，任意视图下 DOM 中 Agent 文本输入框（`textarea[data-agent-input]`）计数 MUST 恒为 `1`。

#### Scenario: 空画布显示破冰卡，出现元素后切换到底部常驻，清空后恢复
- **WHEN** 用户冷启动进入 0 个元素的画布，随后向画布添加 1 个元素，再删除该元素使画布重新为空
- **THEN** 0 个元素时渲染居中破冰卡（`data-testid="command-bar-launcher"`），包含多行粘贴框、3 个破冰胶囊与模板入口；出现第 1 个元素后切换为底部常驻形态（`data-testid="command-bar-docked"`）；清空后恢复破冰卡形态，且整个过程全应用仅存在 1 个 Agent 文本输入框

#### Scenario: 破冰卡粘贴文本提交在 Mock 模式下完成建图
- **WHEN** 用户在空画布破冰卡的粘贴框中输入一段 PRD / 需求文本并提交
- **THEN** 指令栏自动拼接「把以下内容转成结构图（流程 / 架构 / 导图择优），优先使用 create_scene 或 create_elements：」前缀并交由现有 Agent Harness 发送，Mock 模式下能完整走完一轮建图并将元素写入画布；`g[data-layer="nodes"]` 下出现可见图形节点，不能以连线层可能存在的空占位 `<g data-type="connector">` 判定建图成功

### Requirement: 指令栏选区跟随 Chip 与手动提及分离
画布有选中元素时，统一指令栏 MUST 自动为每个选中元素生成对应的选区 Chip，并在提交时将这些元素引用注入 Agent Harness 上下文；取消画布选择时 MUST 自动移除选区 Chip，同时保留用户通过 `@` 手动添加的引用 Chip。存在选区时，指令栏 MUST 展示 `INLINE_QUICK_ACTIONS` 快捷胶囊。

#### Scenario: 框选 3 个元素生成 3 个选区 Chip 并在提交时注入上下文
- **WHEN** 用户在画布上选中 3 个元素并在统一指令栏提交修改指令
- **THEN** 指令栏展示 3 个对应的选区 Chip，提交后传递给 Agent Harness 的上下文包含这 3 个元素的引用

#### Scenario: 取消选择仅移除自动选区 Chip，保留手动 `@` Chip
- **WHEN** 用户通过 `@` 手动添加 1 个元素 Chip，再选中另外 2 个画布元素，最后点击空白处取消画布选择
- **THEN** 选中期间 3 个元素 Chip 同时可见；取消选择后 2 个自动选区 Chip 立即移除，手动 `@` 添加的 Chip 保持不变

## REMOVED Requirements

### Requirement: 应用方式开关在右侧协作舱与全屏对话视图必须一致
**Reason**: 统一画布指令栏重构（`#192`）将右侧「对话与审计」抽屉中的 `AgentPanel` 调整为只读对话与执行历史视图，输入与控制区统一收拢至画布主界面的 `CanvasCommandBar`。
**Migration**: 应用方式开关统一保留在画布底部 `CanvasCommandBar` 与全屏对话视图（激活时）中，行为与文案保持一致。
