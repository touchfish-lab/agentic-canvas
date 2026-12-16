## MODIFIED Requirements

### Requirement: Harness 协议兼容、级联删除无绕过保护与并发熔断配对
`AgentHarness` 与 `AnthropicAdapter` SHALL 在实时 Steering、级联批量删除与并行工具熔断场景下保持协议合法性与状态一致性。

#### Scenario: Anthropic 协议下工具返回后注入实时 Steering
- **WHEN** 使用 Anthropic 协议在工具结果返回后注入一条或多条实时 Steering 指令
- **THEN** 序列化后的 `messages` 严格保持 `user` / `assistant` 角色交替，将相邻 `tool_result` 与 Steering 文本块合并至同一条 `user` 消息，不触发上游 HTTP 400。

#### Scenario: 级联删除达到阈值触发自动确认保护与并行熔断配对
- **WHEN** Agent 发起 `delete_elements` 删除 1 个场景（含多个子元素）或 1 个连接 3 条以上连线的枢纽节点，或同 step 并行多个工具调用中途触发 `loop_detected`
- **THEN** 前端先执行含场景子元素与连线级联统计的 `dryRunTool`，当历史目标数量 `>= 3` 时强制弹出「批量删除保护」确认卡片；并行熔断时为剩余未执行工具补齐 `resume` 配对后再结束本轮。

#### Scenario: 仅更新过的既有元素仍受保护
- **WHEN** 本轮更新 3 个历史元素后删除这些元素
- **THEN** 仍须确认，只有本轮成功事务中的创建操作能证明草稿来源
