## ADDED Requirements

### Requirement: 工具入参安全容忍根对象末尾多余闭合大括号

Runtime 在通过 `parseToolArguments` 解析上游返回的工具调用 JSON 参数时，在保持「合法 JSON 直接解析、真实截断/语法错误/非对象/多对象拼接严格报错」的前提下，当完整合法的根 JSON 对象末尾仅多出空白与多余的闭合大括号 `}` 时，必须（MUST）通过 JSON 字符串与转义感知的深度扫描安全剥离尾部多余 `}` 并返回解析后的对象，不得（MUST NOT）误判为流被截断而中断本轮工具执行。

#### Scenario: 嵌套工具入参末尾多出一个闭合大括号时成功解析

- **WHEN** 上游模型返回完整工具调用流（含 `finish_reason: "tool_calls"` 与 `[DONE]`），累积参数为合法根对象末尾多出一个 `}`（如 `{"template":"mindmap","title":"计组"}}`，或字符串内部包含 `}` 与转义引号 `\"`）
- **THEN** `parseToolArguments` 安全剥离尾部多余 `}` 并返回完整参数对象，Runtime 正常发出 `tool-call` 事件

#### Scenario: 真实截断或拼接多个对象时仍严格拒绝

- **WHEN** 上游返回缺失闭合括号的半截 JSON（如 `{"elements":[`）、未闭合字符串、内部语法错误、非对象 JSON（如 `[1,2]`）或两个连续拼接对象（如 `{"a":1}{"b":2}`）
- **THEN** `parseToolArguments` 必须（MUST）继续抛出 `ProviderRequestError`（HTTP 502），不得（MUST NOT）返回空对象或静默丢弃后半段数据
