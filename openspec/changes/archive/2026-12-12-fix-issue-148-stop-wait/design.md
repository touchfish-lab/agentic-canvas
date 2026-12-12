# Design: fix-issue-148-stop-wait

## 1. 竞态根因

`#192`（统一画布指令栏）合并后，画布模式下的指令输入框与「停止」按钮（`aria-label="停止"`）均挂载在 `.canvas-command-bar` 中，不再出现在 `right-workbench` 内。`issue-148-typography-floor.spec.ts` 原先对 `right-workbench` 执行 `getByRole('button', { name: '停止' }).waitFor({ state: 'hidden' })`，因元素不存在而 0ms 立即返回，使后续切换全屏「AI 协作」视图并执行 `expectBodyTextAtLeast14(page, '.agent-feed')` 时，助手回复 `.agent-text` 尚未完成渲染。

## 2. 修复方案

在 `e2e/specs/f9-ux-audit/issue-148-typography-floor.spec.ts` 新增局部辅助函数 `sendExampleFlowAndWaitSettled(page)`：
1. 调用 `sendPromptInRightAgent(page, '生成示例流程图')`；
2. 自动重试等待 `page.getByTestId('right-workbench').locator('.agent-text')` 非空（确认助手回复正文已实际落盘到消息流）；
3. 自动重试等待 `page.locator('.canvas-command-bar').getByRole('button', { name: '停止' })` 数量归零（确认运行态已彻底收口）。

第 1 条用例（8 套主题切换）与第 2 条用例（全屏对话页与弹层字号检查）统一复用该辅助函数，移除第 1 条用例中用于掩盖竞态的 `waitForTimeout(400)`。
