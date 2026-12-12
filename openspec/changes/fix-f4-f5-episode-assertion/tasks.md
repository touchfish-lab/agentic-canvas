# Tasks

## 1. 折叠交互断言契约的离线单测

- [x] 1.1 新增 `src/agent/panel/__tests__/episode-assertion-contract.test.tsx`，构造一条 `arrange_elements` 成功记录（`已按 column 整理 4 个元素`、4 个 affectedIds），断言默认折叠态 `data-expanded="false"` 且无 `.exec-card`；运行 `npx vitest run src/agent/panel/__tests__/episode-assertion-contract.test.tsx` 通过
- [x] 1.2 在同一单测中断言展开摘要后 `.exec-card` 与 4 个 `.exec-ref` 可见、`exec-result` 未 open，点开「查看结果」后正文精确为结果原文，`.exec-params` 入参可独立展开；运行同一命令通过

## 2. E2E helper 与结构化断言改造

- [x] 2.1 在 `e2e/helpers/workbench.ts` 新增按摘要文本定位 + `data-expanded` 两阶段等待、条件展开轮次摘要的 helper（不使用 `waitForTimeout`）；运行 `npm run typecheck` 与 `npm run format:check` 通过
- [x] 2.2 把 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 的 `@F4.1 @F4.2 @F4.4` 第 4 步改为等待整理轮次摘要稳定并展开、断言 `arrange_elements` 卡片与 4 个引用 Chip、显式展开 `exec-result` / `exec-params` 后精确断言结果原文或 `"layout":"column"`、追加画布同 x 不同 y 结构化断言；运行 `npm run typecheck`、`npm run lint`、`npm run test:matrix` 与 `npx tsx scripts/verify-feature-matrix.ts` 通过，且源码中不存在 `toContainText('column')` 与 `waitForTimeout`

## 3. 非真机门禁、PR 与放行证据

- [x] 3.1 本地跑 `npm run lint`、`npm run format:check`、`npm run typecheck`、`npm test`、`npm run build`、`npm run build:server`、`npm run eval:mock`、`npm run test:matrix`、`npx tsx scripts/verify-feature-matrix.ts`、`npx -y @fission-ai/openspec@1.14.0 validate fix-f4-f5-episode-assertion`、`validate --all --strict`、`validate --changes`，全部通过并把摘录写入 PR 描述
- [x] 3.2 以干净中文 commit 推送 `fix/f4-f5-episode-assertion` 并 `gh pr create` 到 main，PR 描述关联 issue #220 与 change `fix-f4-f5-episode-assertion`；必要时按 AGENTS.md 用 `gh workflow run CI --ref` 补跑，但只以同 sha `pull_request` CI SUCCESS（`gh api .../actions/runs/<id>` 核 event / head_sha / conclusion / `pull_requests[].base.sha`）为真机门禁
- [x] 3.3 在 PR 用中文 @mengh04 / @szzhangkkk 请求另一线独立复核；不自行 approve / merge，按四项硬门槛留待具授权会话或监控任务合并，合并前核 squash 信息无 `@tencent.com`
