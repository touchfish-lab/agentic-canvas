# 任务清单: agent-workflow-eval-suite

> 关联 Issue: #113 · 负责人: `SummerOneTwo × B线`

## 1. OpenSpec 工件与评测类型契约

- [x] 1.1 基于 `main` 变基 `feat/agent-workflow-eval-suite` 并完成 `agent-workflow-eval-suite` OpenSpec 严格校验
- [x] 1.2 实现 `evals/types.ts`、`evals/tracer.ts`（`HarnessPlugin` 轨迹采集器）与 `evals/taxonomy.ts`（含 `FORBIDDEN_TOOL_CALL` 与 `PROMPT_INJECTION_LEAK` 区分的失败根因归类器）

## 2. 四层评分器、无头运行器与抗饱和扩题引擎

- [x] 2.1 实现 `evals/graders.ts`（G1 不变量与自纠率、G2 规则引擎健康分、G3 选区零误伤与工具路由、G4 `--judge` 可选语义评分）
- [x] 2.2 实现 `evals/perturb.ts`（背景噪声注入、长历史压缩垫片与口语化指代扰动算子）
- [x] 2.3 实现 `evals/runner.ts` 与 `evals/cli.ts`（支持 `Pass@1` / `Pass^k` 统计、Markdown/JSON 报告生成与基线退化门禁对比）

## 3. W1~W6 共 30 道标准工作流基准题集与单测

- [x] 3.1 编写 W1~W6 六大工作流共 30 道标准评测题（`evals/cases/`）及 `regressions/*.repro.json` 导入适配器
- [x] 3.2 编写 `evals/__tests__/eval-framework.test.ts` 全面验证评分器、零误伤检测、提示词注入拦截、根因归类与扰动扩题器

## 4. CI 门禁接入、文档更新与验收

- [x] 4.1 更新 `package.json`、`tsconfig.qa.json`、`.gitignore`、`.github/workflows/ci.yml`（接入 `npm run eval:mock`）与 `docs/QA-AND-EVAL-FRAMEWORK.md`
- [x] 4.2 通过全套门禁（`lint`、`format:check`、`typecheck`、`test`、`eval:mock`、`test:e2e`、`openspec validate --all --strict`）并提交 PR
