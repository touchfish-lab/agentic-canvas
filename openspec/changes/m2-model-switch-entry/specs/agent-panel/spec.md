# agent-mode-switch 规格增量

## ADDED Requirements

### Requirement: 模式切换入口在全部视图可达

凡是向用户展示当前 Agent 运行模式的视图，必须（MUST）在配置了真实 provider 时提供可交互的模式选择器；选择器必须（MUST）使用统一的 `aria-label="Agent 模式"`，且在任意视图切换后写入同一个持久化偏好键。

选择器必须（MUST）只在候选模式多于一项时渲染；只有一项时必须（MUST NOT）渲染交互控件，改为显示该模式的短标签文本。

#### Scenario: 落地页可切换

- **WHEN** 配置了 `VITE_AGENT_PROVIDER` 与 `VITE_AGENT_MODEL`，且用户停留在落地页
- **THEN** 落地页出现 `combobox "Agent 模式"`，选项包含 `Mock(离线演示)` 与真实 provider 标签
- **AND** 用户切换后提交指令，首个 turn 使用切换后的模式

#### Scenario: 画布视图可切换

- **WHEN** 用户位于画布视图且已配置真实 provider
- **THEN** 模式胶囊是可交互的选择器而非只读文本
- **AND** 切换后 `Inspector` 展示的模式标签同步更新

#### Scenario: 未配置真实 provider 时不出现空交互

- **WHEN** `VITE_AGENT_PROVIDER` 未配置或无法识别
- **THEN** 落地页与画布视图都不渲染 `combobox "Agent 模式"`
- **AND** 两处显示 `Mock` 短标签文本

### Requirement: 模式标识必须反映实际配置

模式标识必须（MUST）由运行时配置推导，不得（MUST NOT）使用写死的字符串。未配置真实 provider 时显示 Mock；配置后显示 provider 与模型名，模型名为空时显示「默认模型」。

#### Scenario: 配置后不再显示 Mock

- **WHEN** `.env` 配置了 `VITE_AGENT_PROVIDER=openai-compatible` 与 `VITE_AGENT_MODEL=deepseek/deepseek-flash`
- **THEN** 落地页的模式标识显示 `OpenAI · deepseek/deepseek-flash`，不得显示 `Mock · M1`

#### Scenario: 模型名为空

- **WHEN** 配置了 provider 但 `VITE_AGENT_MODEL` 为空或纯空格
- **THEN** 模式标识显示 `OpenAI · 默认模型`

### Requirement: 运行中禁止切换

本轮 turn 正在执行时，所有视图的模式选择器必须（MUST）处于禁用状态，并通过 `title` 说明原因；本轮结束后必须（MUST）恢复可用。

#### Scenario: 对话流运行中

- **WHEN** Agent 正在执行一轮对话
- **THEN** 选择器 `disabled`，`title` 为「本轮结束后可切换模式」
- **AND** 本轮结束后选择器恢复可交互
