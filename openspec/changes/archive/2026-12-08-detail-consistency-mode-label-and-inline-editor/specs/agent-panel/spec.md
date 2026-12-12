## ADDED Requirements

### Requirement: 模式候选名称使用全角标点

模式选择器中的 Mock 候选模式名必须（MUST）显示为全角括号的「Mock（离线演示）」，与界面其余中文文案保持同一套标点；候选模式名不得（MUST NOT）出现半角括号写法。

#### Scenario: 配置真实 provider 后模式名显示全角括号

- **WHEN** 配置了真实 provider，落地页与画布工作台顶栏出现模式选择器
- **THEN** 无障碍语义层的候选选项与可见的模式触发器均显示「Mock（离线演示）」，任何候选名称中都不含半角括号

## MODIFIED Requirements

### Requirement: 模式切换入口在全部视图可达

凡是向用户展示当前 Agent 运行模式的视图，必须（MUST）在配置了真实 provider 时提供可交互的模式选择器；选择器必须（MUST）使用统一的 `aria-label="Agent 模式"`，且在任意视图切换后写入同一个持久化偏好键。

选择器必须（MUST）只在候选模式多于一项时渲染；只有一项时必须（MUST NOT）渲染交互控件，改为显示该模式的短标签文本。

#### Scenario: 落地页可切换

- **WHEN** 配置了 `VITE_AGENT_PROVIDER` 与 `VITE_AGENT_MODEL`，且用户停留在落地页
- **THEN** 落地页出现 `combobox "Agent 模式"`，选项包含 `Mock（离线演示）` 与真实 provider 标签
- **AND** 用户切换后提交指令，首个 turn 使用切换后的模式

#### Scenario: 画布视图可切换

- **WHEN** 用户位于画布视图且已配置真实 provider
- **THEN** 模式胶囊是可交互的选择器而非只读文本
- **AND** 切换后 `Inspector` 展示的模式标签同步更新

#### Scenario: 未配置真实 provider 时不出现空交互

- **WHEN** `VITE_AGENT_PROVIDER` 未配置或无法识别
- **THEN** 落地页与画布视图都不渲染 `combobox "Agent 模式"`
- **AND** 两处显示 `Mock` 短标签文本
