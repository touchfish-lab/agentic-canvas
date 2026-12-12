# Spec Delta

## ADDED Requirements

### Requirement: 统一画布指令栏架构下的 E2E 轮次收敛等待

真机 Playwright E2E 用例在画布视图发送指令并等待本轮结束时，MUST 等待 `.canvas-command-bar` 中的「停止」状态归零及助手回复正文（`.agent-text`）实际渲染就绪，不得（MUST NOT）仅等待 `right-workbench` 内不存在的「停止」按钮或依赖固定 `waitForTimeout` 掩盖渲染时序。

#### Scenario: @F9.6 全屏对话页字号检查稳定采到助手正文

- **WHEN** 在画布工作台发送「生成示例流程图」后切换到全屏「AI 协作」视图并执行 `expectBodyTextAtLeast14(page, '.agent-feed')`
- **THEN** 用例先确认 `right-workbench` 内 `.agent-text` 数量大于 0 且 `.canvas-command-bar` 无「停止」按钮，切换视图后 `.agent-feed` 稳定存在至少一段正文文字并通过 14px 字号下限断言
