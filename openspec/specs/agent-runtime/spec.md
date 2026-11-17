# agent-runtime Specification

## Purpose

定义模型接入层的契约:统一 Runtime 接口隔离具体 provider,支持可替换实现——真实 provider 走原生 function calling 并覆盖流式与非流式行为,Mock Agent 离线可用。使上层 Harness 与工具体系不绑定任何模型供应商。

## Requirements

### Requirement: 统一 Runtime 接口
Agent Runtime 的接口定义必须(MUST)位于 `src/shared/`:包含发起对话、接收事件流(文本增量、工具调用、工具结果、错误)的统一签名。对话面板与工具执行层必须(MUST)只依赖该接口,禁止依赖任何具体供应商实现。用户在对话面板发出的一条消息即一条用户指令。Runtime 必须(MUST)在指令发起时生成新的 `episode` ID(全局唯一字符串,UUID v4)并传入工具执行上下文,同一用户指令触发的全部工具执行共享同一 `episode`;`episode` 由工具执行层只引用不生成(见 design D14)。

#### Scenario: 调用方与实现解耦
- **WHEN** 对话面板发起一轮用户指令
- **THEN** 面板通过 shared 接口接收事件流,对当前注入的是哪一个 Runtime 实现无感知

#### Scenario: episode 生成与共享
- **WHEN** 一条用户指令依次触发多次工具调用,随后用户发起下一条指令
- **THEN** 第一条指令的全部工具执行共享同一 `episode`,第二条指令的工具执行使用新的 `episode`

### Requirement: 可替换实现
Runtime 接口必须(MUST)至少有三个实现:Mock Agent、OpenAI 兼容实现、Anthropic 实现,由组装层注入选择。同一套脚本化测试场景必须(MUST)在 Mock 实现与真实供应商实现上都能通过,以验证可替换性成立;CI 中该验证仅以 Mock 实现执行,真实供应商实现的一致性在 M2 里程碑末联调与 M4 交叉验收时人工验证(可录制回放),不进入 CI 门禁。

#### Scenario: 切换实现
- **WHEN** 组装层将注入的 Runtime 从 Mock 切换为任一真实供应商实现
- **THEN** 对话面板与工具链路无需任何代码改动即可工作

#### Scenario: 可替换性验证
- **WHEN** 运行同一套脚本化对话场景的测试
- **THEN** Mock 实现与真实供应商实现在同一接口契约下均通过

### Requirement: provider 原生 function calling
工具调用必须(MUST)使用 provider 原生 function calling 机制(OpenAI tools 或 Anthropic tool_use),禁止通过提示词要求模型输出裸 JSON。模型产生幻觉元素 ID 时,必须(MUST)依赖工具校验层返回的 tool result 错误实现自纠。

#### Scenario: 工具调用回合
- **WHEN** 模型决定调用画布工具
- **THEN** 调用经由 provider 原生 tool calling 通道传递到 Tool Registry,参数结构由 provider 协议保证

### Requirement: 流式与非流式行为
纯文本回复必须(MUST)流式输出到对话面板;包含工具调用的回合必须(MUST)以非流式方式处理(工具调用参数在 provider 协议中分片增量到达,统一采用非流式收齐后处理)。

#### Scenario: 混合回复
- **WHEN** 一轮回复先输出说明文本再发起工具调用
- **THEN** 文本部分流式到达面板,工具调用部分在非流式收齐后进入执行链路

### Requirement: Mock Agent 离线可用
Mock Agent 必须(MUST)在不依赖网络与真实模型 API 的前提下工作,支持脚本化驱动指定回复与工具调用序列,用于自动化测试、本地开发与无网络环境演示。

#### Scenario: 无网络环境
- **WHEN** 在无网络环境下使用 Mock 模式发起对话并请求画布改写
- **THEN** Mock Agent 按脚本返回文本与工具调用,画布改写链路完整可用

#### Scenario: 测试驱动
- **WHEN** 自动化测试需要构造确定的对话与工具调用序列
- **THEN** Mock Agent 可按脚本精确回放该序列,供测试断言
