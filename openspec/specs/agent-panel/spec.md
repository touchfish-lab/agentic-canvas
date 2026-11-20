# agent-panel Specification

## Purpose

Agent 面板的模式入口与工作台外壳。本规格约束模式切换入口在落地页、画布视图与设置抽屉三处的一致性(同一持久化键、运行中禁用、未配置真实 provider 时不出现空交互)、模式标识必须由运行时配置推导,以及工作台深色外壳与落地页浅色风格的分界。目标是用户在任何视图都能看到并切换自己实际运行的模式。

> 来源:`m2-model-switch-entry` 的规格增量已并入本文件。

## Requirements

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

### Requirement: 选择器使用自定义弹层

模式选择器必须（MUST）以自定义触发器与弹层呈现，不得（MUST NOT）依赖原生 `select` 的选项列表作为可见交互；同时必须（MUST）保留一个视觉隐藏的原生 `select` 作为语义层，使 `combobox "Agent 模式"` 在无障碍树中始终可定位。

弹层必须（MUST）支持点击外部与 `Escape` 关闭；位于页面底部的选择器，其弹层必须（MUST）向上展开以免溢出视口。

#### Scenario: 顶栏选择器

- **WHEN** 用户点击顶栏的模式触发器
- **THEN** 出现自定义弹层，列出全部模式并标记当前选中项
- **AND** 点击其它模式后弹层关闭且模式立即切换

#### Scenario: 底部选择器向上展开

- **WHEN** 用户点击 composer 内的模式触发器
- **THEN** 弹层出现在触发器上方，且完整落在视口内

### Requirement: 工作台视觉外壳

工作区（`started` 为真）必须（MUST）呈现深色外壳：侧栏、顶栏、画布舞台背景、检查器与消息区使用深色底；画布内容区域必须（MUST）保持浅色底以保证作品可读。首屏落地页必须（MUST）保持其浅色风格，不受工作区配色影响。

所有文字与承载背景的对比度必须（MUST）足以阅读，不得（MUST NOT）出现深色底上叠浅色卡片导致的不可读文本。

#### Scenario: 进入工作区

- **WHEN** 用户从落地页进入工作区
- **THEN** 侧栏与顶栏为深色，画布为浅色白纸
- **AND** 用户与 Agent 消息在深色消息区内清晰可读

#### Scenario: 停留在落地页

- **WHEN** 用户尚未进入工作区
- **THEN** 落地页维持浅色渐变风格，不出现深色外壳样式

### Requirement: 设置入口与抽屉

工作台必须（MUST）提供可用的设置入口，以右侧抽屉呈现，不得（MUST NOT）跳转页面或遮挡当前画布内容之外的工作状态。抽屉必须（MUST）包含：模式切换、环境光效开关、清空数据；并必须（MUST）支持 `Escape` 与点击遮罩关闭。

在抽屉内切换模式必须（MUST）与其它视图的选择器写入同一持久化键，并在所有入口即时反映。

#### Scenario: 打开设置切换模型

- **WHEN** 用户点击侧栏设置按钮并在抽屉内选择真实 provider
- **THEN** 抽屉内的当前模式、顶栏胶囊与 composer 全部更新
- **AND** 本地偏好键写入 `real`

#### Scenario: 关闭环境光效

- **WHEN** 用户关闭抽屉内的「环境光效」开关
- **THEN** 强调色停止随时间漂移并保持当前配色

### Requirement: 指令发起与消息流
对话面板必须(SHALL)提供输入框供用户发起自然语言指令,并以消息流展示用户指令与 Agent 回复(文本回复流式呈现)。一条用户消息即一条用户指令,发起时生成新的 episode(见 agent-runtime 规格)。

#### Scenario: Mock 对话往返
- **WHEN** 用户在 Mock 模式下发送一条指令
- **THEN** 消息流出现该指令与 Mock Agent 的脚本化回复

### Requirement: 工具执行记录展示
Agent 每次工具调用必须(MUST)在面板中以执行记录形式可见:工具名、入参摘要、执行结果(成功含影响摘要、失败含错误信息)。记录与 episode 关联,同一条指令的多次工具执行归为一组。

#### Scenario: 首工具执行留痕
- **WHEN** Mock Agent 脚本触发一次 `create_elements` 调用
- **THEN** 面板出现该调用的执行记录,含工具名与执行结果

### Requirement: 回复引用元素定位
Agent 回复或执行记录引用具体元素时(affectedIds),用户点击引用必须(MUST)触发画布定位高亮(联动 store 的 highlight/focus 瞬态)。

#### Scenario: 点击执行记录定位元素
- **WHEN** 用户点击一条执行记录中的元素引用
- **THEN** 画布高亮对应元素

### Requirement: Mock 模式装配
面板必须(MUST)通过组装层注入的 Runtime 实例工作,M1 默认装配 Mock 实现;面板代码不得(MUST NOT)依赖具体 Runtime 实现的内部结构(可替换性见 agent-runtime 规格)。

#### Scenario: 面板对 Runtime 无感知
- **WHEN** 组装层将 Runtime 从 Mock 切换为其他实现
- **THEN** 面板代码零改动

### Requirement: 运行中实时插话纠偏与批量删除自动保护

对话面板（`AgentPanel`）与 `useAgentHarness` 必须（MUST）在 Agent 执行期间保持输入框可输入状态以支持实时 Steering 纠偏（同时保留「停止」按钮并展示待生效纠偏胶囊）；在未开启全局 Dry-Run 预览时，当 `delete_elements` 目标数量大于等于 3 个元素时必须（MUST）自动触发轻量「批量删除保护」确认卡，拒绝则零写库，批准则原子执行删除。

#### Scenario: 运行期间直接输入纠偏指令而不强行中断本轮

- **WHEN** Agent 正在执行多步工具调用（`busy === true`），用户在输入框键入纠偏说明并点击发送纠偏
- **THEN** 输入框无需等待本轮停止即可提交，面板展示待生效纠偏状态并保留停止按钮，纠偏指令通过 `harness.steer` 注入当前轮次

#### Scenario: 非预览模式下批量删除 3 个及以上元素触发自动确认保护

- **WHEN** 全局预览开关关闭（`previewMode === false`），模型调用 `delete_elements` 删除 3 个及以上画布元素
- **THEN** 面板自动弹出标注「批量删除保护」的确认卡片；点击「拒绝并调整」时零元素被删除并将拒绝反馈回传模型，点击「确认应用到画布」后执行原子删除；删除 1 至 2 个元素时不触发确认直通执行
