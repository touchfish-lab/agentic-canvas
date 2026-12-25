# Tasks: decouple-receipt-and-ask-mode

- [x] 1. 新增 `src/tools/read-only.ts` 并在 `src/tools/index.ts` 与 `evals/graders.ts` 复用单源只读工具白名单
- [x] 2. 删除 `src/agent/quality/receipt-language.ts` 与 `receipt-graph.ts`，精简 `receipt-facts.ts` 并重写 `EditReceipt` 为零正则、纯真实事务事实核对器
- [x] 3. 改造 `ProviderRuntime`、`AgentHarness`、`MockPlanner` 与 `assembly.ts`，接入 `CanvasWriteMode`（`'edit' | 'ask'`）物理裁剪与双层拦截，并恢复全程实时流式正文透传
- [x] 4. 在 `modelConfigPreference.ts`、`ComposerControls.tsx`、`CanvasCommandBar.tsx`、`AgentPanel.tsx` 与 `App.tsx` 接入持久化 `writeMode` 与「Agent 编辑 / Ask 只读」选择器
- [x] 5. 重构回执与 Ask 只读模式单测（`verified-receipts`、`receipt-commit`、`receipt-lifecycle`、`receipt-prompts`、`receipt-samples`、`receipt-scene-order`、`flow-direction` 及偏好/UI 测试）
- [x] 6. 更新 `scripts/check-receipts.mjs`、`package.json`、E2E 契约（`verified-edit.spec.ts`、`issue-165-provider-error-guidance.spec.ts`）与文档（`docs/`）
- [x] 7. 运行本地全套非真机校验并通过 Magpie DeepSeek 35 题复测验证改进效果
