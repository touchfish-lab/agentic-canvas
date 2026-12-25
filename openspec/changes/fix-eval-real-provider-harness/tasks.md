# Tasks: fix-eval-real-provider-harness

- [x] 1. 在 `evals/types.ts` 新增 `allowedUnresolvedToolErrors` 声明类型，并同步扩展 `SemanticJudgeFn` 证据字段契约
- [x] 2. 在 `evals/runner.ts` 实现 `withRelativeApiFetchOrigin` 与真实 provider 的 `resolveEvalContextWindow` 计算并接入 `runSingleTrial`
- [x] 3. 在 `evals/graders.ts` 实现 `allowedUnresolvedToolErrors` 过滤逻辑与 `buildJudgeCanvasEvidence` 结构化画布/工具证据摘要
- [x] 4. 在 `evals/cli.ts` 挂载 `withRelativeApiFetchOrigin`，并将 `canvasEvidence` 注入 `createSemanticJudge` 提示词
- [x] 5. 更新 `w2-04`、`w2-07`、`w4-01`、`w5-02`、`w5-03`、`w6-01` 用例断言与预期拒绝白名单（不放宽任何质量下限）
- [x] 6. 在 `evals/__tests__/eval-framework.test.ts` 补充 5 项修复的单元测试
- [x] 7. 运行本地全套非真机校验（`lint`、`format:check`、`typecheck`、`test`、`eval:mock`、`eval:perturb`、`build`、`build:server`、`openspec validate --all --strict`）并用 Magpie DeepSeek 重跑 35 题复测对比
