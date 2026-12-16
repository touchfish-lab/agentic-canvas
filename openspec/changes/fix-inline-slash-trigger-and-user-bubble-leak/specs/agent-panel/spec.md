## MODIFIED Requirements

### Requirement: 统一画布指令栏作为全应用唯一 Agent 主输入
画布工作台 MUST 在 `WorkbenchShell` 通过 `CanvasCommandBar` 或展开的对话抽屉 `AgentPanel` 提供唯一的 Agent 输入框。粘贴建图的工具引导 MUST 只出现在模型系统提示中，用户消息保留可读建图意图和原文。

#### Scenario: 空画布显示破冰卡，出现元素后切换到底部常驻，清空后恢复
- **WHEN** 用户在空画布添加首个元素，再删除该元素并刷新
- **THEN** 含多行输入、三个快捷入口和模板的 `command-bar-launcher` 切换到 `command-bar-docked`，删除后保持停靠，空画布刷新后恢复破冰卡；任一输入视图只有一个 `textarea[data-agent-input]`

#### Scenario: 破冰卡粘贴文本提交在 Mock 模式下完成建图
- **WHEN** 用户粘贴需求文本并提交，或使用粘贴转图入口
- **THEN** Agent Harness 接收建图意图和原文，离线模式能在 `g[data-layer="nodes"]` 创建可见图形，气泡和刷新后的记录保留换行、缩进和折叠，应用不在用户消息中添加工具名

## ADDED Requirements

### Requirement: 内联技能命令与自然语言共存
输入框 MUST 仅在开头或空白后识别技能斜杠，无候选项时允许正常回车提交。

#### Scenario: 自然语言和空结果可以发送
- **WHEN** 用户输入 `周六/周日安排`、`上下级/求助关系` 或 `/不存在的技能` 并按 Enter
- **THEN** 前两项不打开技能列表，最后一项关闭空列表，均向输入框提交一次原文

#### Scenario: 光标处选择有效技能
- **WHEN** 用户在开头或空白后输入 `/flow` 或 `/audit`
- **THEN** 支持方向键选择、Enter 或 Tab 确认，保留光标后的正文；中文后的 `@` 保留提及能力

### Requirement: 提及名称和来源可辨
手动提及 MUST 单行展示名称，和自动选区分开计数，选择器不得遮盖模型选择行。

#### Scenario: 手动提及与画布选区同时存在
- **WHEN** 用户选中图形并手动提及 `矩形「Redis Lua 预扣库存」`
- **THEN** 提及显示 `Redis Lua 预扣库存`，完整名称可查询，折叠指令栏单独标注选区与提及，选择器与模型行无交集
