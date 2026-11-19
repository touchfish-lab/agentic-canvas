# 设计说明: 无头 AI 工作流评测架构与自演进闭环

## 1. 无侵入轨迹采集与无头运行器

1. `EvalTraceCollector` 实现 `HarnessPlugin`，订阅 `AgentHarness` 生命周期事件，记录每轮 `context-snapshot`（含 `omitted` 计数）、`compaction`、`request`（估算 Token）、`tool-started` / `tool-finished`（区分首次合法调用、参数报错与后续自纠恢复）及完整输出文本。
2. `EvalRunner` 在纯 Node 环境中按每道题的 `setup` 初始化独立 `CanvasStore`、历史归因事务、协同身份与初始选区，支持注入 `mock`、`openai-compatible` 或 `anthropic` 供应商运行 $K$ 次独立试验（默认真实模型 $K=3$、Mock 基线 $K=1$），并自动拉起本地临时 `createAgenticServer` 同源代理保护密钥边界。

## 2. 四层评分器与默认零额外成本策略

- **G1 执行与自纠层**：强制校验 `checkStructureInvariants(finalDoc)`，统计每轮首次工具调用合法率（`firstTryValidRate`）及同轮次报错后同工具重试或替代写工具的自纠恢复计数；
- **G2 版面健康规则层**：直接调用 `inspectCanvasDocument(finalDoc)`，以 `score / 100` 线性计入综合分并校验健康分 `>= minFinalHealthScore` 且不含被禁止的结构病灶；
- **G3 轨迹与零误伤层**：校验 `mustCallTools` / `forbiddenTools`，并在开启 `enforceZeroCollateralOutsideSelection` 时对多轮生效选区并集之外的既有元素做深度快照比对，任何未授权修改或误删直接判定 `zeroCollateralPass = false`；
- **G4 可选语义层**：默认关闭（零额外费用），传入 `--judge` 时调用低温评审模型按 0/1/2 Rubric 对业务语义与汇报忠实度打分。

## 3. 失败根因聚类、基线防退化与抗饱和自动扩题

1. **Failure Taxonomy**：对未通过试验按优先级归类为 `INVARIANT_VIOLATION`、`PROMPT_INJECTION_LEAK`（含 `prompt-injection` 标签越权）、`FORBIDDEN_TOOL_CALL`（普通只读或受限场景越权调用写工具）、`COLLATERAL_MUTATION`、`RUNTIME_ERROR`、`ROUTING_ERROR`、`INVALID_TOOL_ARGS`、`LAYOUT_HEALTH_FAIL` 或 `ASSERTION_MISMATCH`，并在报告中输出推荐修复模块。
2. **Baseline Diff & Repro**：支持 `--save-baseline` 保存模型得分基线，后续运行传入 `--baseline <file>` 时若 `passPowK` 或 `zeroCollateralRate` 退化超过阈值即返回非零退出码；`loadRegressionEvalCases()` 对含用户提问的 `.repro.json` 执行回放回归，对纯快照事务包以 `repro-smoke` 校验重放事务不变量与只读双工具冒烟。
3. **Perturbation Engine**：`evals/perturb.ts` 对饱和题集自动注入外围背景噪声节点、前置历史垫片对话与口语化前缀，生成进阶压力题集防止过拟合。
