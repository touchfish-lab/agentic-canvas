# 变更提案: 无头 AI 工作流评测套件、四层评分器与抗饱和自演进框架

## 为什么

1. 常规单元测试无法持续量化真实大模型（DeepSeek / OpenAI / Anthropic）在多步画布生成、选区局部精修、脏画布诊断自愈、大画布裁剪检索以及间接提示词注入防御中的稳定性（`Pass^3`）与零误伤率。
2. 需要一套不依赖慢速 DOM、直接复用无头 `AgentHarness` 与单源规则引擎 `inspectCanvasDocument` 的评测与抗饱和扩题闭环，以便在修改系统提示词、工具描述或门禁策略时自动检测退化并给出失败根因归类。

## 目标

- 基于 `HarnessPlugin` 无侵入实现 `EvalTraceCollector`，采集完整上下文快照、压缩事件、工具调用序列、报错自纠次数、耗时与估算 Token。
- 实现四层自动评分器（G1 执行与自纠层、G2 `inspectCanvasDocument` 版面健康层、G3 意图轨迹与选区外零误伤层、G4 `--judge` 按需开启的语义 Rubric 层），默认仅运行零额外 Token 成本的 G1~G3。
- 构建覆盖 W1~W6 六大工作流共 30 道标准评测用例及 `regressions/*.repro.json` 动态导入机制。
- 实现 `Pass@1` / `Pass^k` 统计、多类失败根因自动归类（Failure Taxonomy，区分提示词注入 `PROMPT_INJECTION_LEAK` 与普通越权 `FORBIDDEN_TOOL_CALL`）、基线防退化对比与抗饱和自动扰动扩题器（`eval:perturb`），并将确定性 `npm run eval:mock` 接入 GitHub Actions CI 必过门禁。

## 范围与非目标

- 范围：`evals/`、`src/agent/runtime/mock-planner.ts`、`src/agent/runtime/__tests__/mock-planner.test.ts`、`package.json`、`tsconfig.qa.json`、`.gitignore`、`.github/workflows/ci.yml`、`docs/QA-AND-EVAL-FRAMEWORK.md`。
- 非目标：不修改 `src/shared/` 任何冻结接口；不在 CI 中硬编码或调用外部计费大模型接口。
