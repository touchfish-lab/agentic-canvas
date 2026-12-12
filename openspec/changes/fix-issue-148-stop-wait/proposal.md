# 修复 issue-148-typography-floor E2E 仍等待 right-workbench「停止」按钮的竞态 (#226)

## Why

在 PR #224（`d7936beb`，代码树与 `main` `7fdf3e14` 一致）本机全量运行 `npm run test:e2e` 时，`e2e/specs/f9-ux-audit/issue-148-typography-floor.spec.ts:80` 稳定失败（`Error: .agent-feed 下应至少有一段正文文字`）。根因在于 `#192`（`6c4f370`）已将画布模式下的「停止」按钮迁至 `.canvas-command-bar`，而 `issue-148-typography-floor.spec.ts` 第 64 行与第 87 行仍等待 `right-workbench` 内的「停止」按钮 hidden，导致 `waitFor` 立即返回、切换至全屏对话页后在 `MockAgentRuntime` 回复尚未渲染到 `.agent-feed` 时提前采样。

## What Changes

- 在 `e2e/specs/f9-ux-audit/issue-148-typography-floor.spec.ts` 中抽取 `sendExampleFlowAndWaitSettled` 辅助函数：发送指令后先断言 `right-workbench` 出现 `.agent-text` 助手回复正文，再断言 `.canvas-command-bar` 的「停止」按钮数量归零，替换原有失效的 `right-workbench`「停止」等待与固定 `waitForTimeout(400)` 兜底。
- 不修改任何产品源码、不降低任何字号与对比度断言强度。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `review-hardening-and-qa-eval`: 补充对字号/对比度真机 E2E 在统一画布指令栏架构下等待轮次收敛的约束。

## Impact

- 代码：`e2e/specs/f9-ux-audit/issue-148-typography-floor.spec.ts`
- 规格：`openspec/changes/fix-issue-148-stop-wait/specs/review-hardening-and-qa-eval/spec.md`
- 门禁：本地跑全套非真机门禁（`format:check`、`lint`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate`）；真机 E2E 门禁由 PR 的同 SHA `event=pull_request` CI（含 `issue-148-typography-floor.spec.ts`）执行。
