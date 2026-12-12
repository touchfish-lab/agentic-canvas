# Tasks: fix-issue-148-stop-wait (#226)

- [x] 1.1 创建并校验 OpenSpec change `fix-issue-148-stop-wait`
- [x] 2.1 在 `e2e/specs/f9-ux-audit/issue-148-typography-floor.spec.ts` 新增 `sendExampleFlowAndWaitSettled` 替换 `right-workbench`「停止」等待与 `waitForTimeout(400)`
- [x] 3.1 运行全套非真机门禁（`format:check`、`lint`、`typecheck`、`npm test`、`build`、`build:server`、`eval:mock`、`test:matrix`、`openspec validate`），提交干净中文 commit 并发起 PR（`Closes #226`），真机 E2E 由同 SHA `pull_request` CI 门禁验证
