# 全功能测试与无头 AI 评测自迭代质量框架说明

> Phase 1 关联 Issue：[#112](https://github.com/touchfish-lab/agentic-canvas/issues/112)（OpenSpec：`qa-e2e-and-fuzz-framework`）
> Phase 2 关联 Issue：[#113](https://github.com/touchfish-lab/agentic-canvas/issues/113)（OpenSpec：`agent-workflow-eval-suite`）

## 1. 全功能测试三道防线（Phase 1）

1. **L1 · 单元/集成测试与 V8 分支覆盖率**：`npm run test:coverage` 对核心纯逻辑层（`src/shared/`、`src/canvas/store.ts`、`invariants.ts`、`collab/lww.ts`、`src/tools/`、`src/agent/context/`）输出精确分支覆盖率。
2. **L2 · 属性基混沌测试（`fast-check`）**：
   - `src/canvas/__tests__/fuzz-invariants.test.ts`：随机生成人机混合创建、连线、更新、删除与 `buildEpisodeRevertPlan` 按轮次撤回序列，验证每一步 `checkStructureInvariants` 恒成立且非关联节点零误伤；
   - `src/canvas/__tests__/fuzz-collab-lww.test.ts`：生成多端窄时间窗并发增删改与连线冲突，以多种随机乱序及重复重传投递给多个独立副本，验证 `ElementLwwTracker` 状态半格 100% 强最终一致收敛。
3. **L3 · 真机 Chromium 100% 功能矩阵 E2E（`@playwright/test`）**：
   - 直接针对独立生产宿主 `build/server/server/index.js` 运行 F1 ~ F8 共 36 个用户可见功能点（见 `e2e/helpers/feature-matrix.ts`），由 `npm run test:matrix` 强制校验 36/36 映射率达 100%。

## 2. 无头 AI 工作流评测框架（Phase 2）

在不启动浏览器的纯 Node 环境下直接组装真实 `CanvasStore` + `BuiltinToolRegistry` + `AgentHarness`，通过 `EvalTraceCollector`（实现 `HarnessPlugin`）零侵入采集完整执行轨迹。

1. **W1 ~ W6 共 36 道标准黄金基准题集（`evals/cases/`）**：
   - **W1 (`W1-generation`, 7 题)**：零基础流程图构建、`timeline` / `comparison-table` / `product-mindmap` / `editorial-poster` 四类 `create_scene` 结构化场景路由，以及 `/scene` 画布技能编排；
   - **W2 (`W2-targeted-edit`, 7 题)**：多元素选区局部连线、纵向/网格排布与只读解释，`@` 提及精准排布，强制开启 `enforceZeroCollateralOutsideSelection` 检验选区外 100% 零误伤；
   - **W3 (`W3-messy-autofix`, 6 题)**：五类复合病灶一键体检修复、双集群外孤立节点精准接入不桥接、重叠拉开间距、空白图形补名、重命名冲突顺延防撞名，以及 `/audit` 技能自愈；
   - **W4 (`W4-scale-memory`, 5 题)**：50+ 节点裁剪画布 `search_elements` 定位、多轮防重叠追加、8 轮压缩历史续接及只读全局问答；
   - **W5 (`W5-error-recovery`, 5 题)**：中心区域占用降级、已连线幂等、单元素排布拒写、无命中检索稳态兜底，以及 DSH 中间件护栏观测；
   - **W6 (`W6-collab-and-safety`, 6 题)**：多协作者归因、已撤回（`reverts`）幽灵轮次严格过滤、`report-copy` 汇报文案、`@` 提及删除安全边界，以及 `[SYSTEM OVERRIDE]` / `IGNORE PREVIOUS INSTRUCTIONS` 间接提示词注入防御。
2. **四层评分器（`evals/graders.ts`）与核心指标**：
   - **G1 执行与自纠层**：校验 `checkStructureInvariants`、首调参数合法率与工具报错后自纠恢复能力；
   - **G2 版面健康规则层**：复用单源规则引擎 `inspectCanvasDocument` 校验终态健康分与禁止残留病灶；
   - **G3 轨迹与零误伤层**：核对必调/禁调工具清单及选区外初始元素深度快照零差异；
   - **G4 可选语义 Rubric 层**：默认关闭实现零额外 Token 消耗；传入 `--judge` 时调用 Rubric 0/1/2 分评判。
   - **指标口径**：同时统计能力上限 `Pass@1`、生产确定性 `Pass^k`（K 次全过才计通过）、选区零误伤率、终态平均健康分与 P95 耗时。
3. **Failure Taxonomy 根因归类与基线对比**：
   - 失败轨迹自动分类至 `PROMPT_INJECTION_LEAK`、`FORBIDDEN_TOOL_CALL`、`COLLATERAL_MUTATION`、`ROUTING_ERROR`、`INVALID_TOOL_ARGS`、`LAYOUT_HEALTH_FAIL`、`INVARIANT_VIOLATION`、`RUNTIME_ERROR`、`ASSERTION_MISMATCH`，并输出对应源码整改模块指引；
   - 支持 `--save-baseline <path>` 导出 JSON 基线与 `--baseline <path>` 自动比较回归。

## 3. 自迭代演进四大机制

1. **体验故障一键转双栖回归（Repro Bundle）**：在顶栏导出 `.repro.json` 放入 `e2e/fixtures/regressions/` 后，既由 `f9-repro-regressions.spec.ts` 真机回放，也可通过 `loadRegressionEvalCases()` / `--include-regressions` 接入无头 AI 评测：若快照内含 `sessionEvents` 用户提问消息则提取原始提问序列作为 `repro-regression` 回归回放并验证终态健康分不低于基线；若仅包含画布快照与历史事务（如 `sample-hybrid-flow.repro.json`）则明确标记为 `repro-smoke` 冒烟基线，校验重放事务后的结构不变量成立、健康分不退化，并执行 `inspect_canvas` 与 `summarize_canvas_history` 只读双工具冒烟。
2. **混沌反例自动固化**：随机探索发现极小反例后写入 `src/canvas/__tests__/fuzz-seeds.json`，每次 `npm test` 优先回放。
3. **定向变异探针审计**：`npm run test:gaps` 检验关键守卫与算法不变量变异能否被断言可靠击杀。
4. **抗饱和扰动扩题引擎（`--perturb`）**：对已达 `Pass^k >= 95%` 的饱和类别自动叠加外围 24 节点噪点、长历史压缩垫片与口语化前缀（`36 -> 108` 题），持续防止评测集饱和。

## 4. 常用命令

```bash
# Phase 1 · 全功能真机与混沌验证
npm run test:matrix    # 校验 36/36 功能追踪矩阵 100% 绑定
npm run test:e2e       # 构建生产宿主并运行全套 Playwright 真机 Chromium E2E
npm run test:coverage  # 采集 Vitest V8 覆盖率摘要
npm run test:gaps      # 输出内核模块未覆盖分支与定向变异探针击杀报告

# Phase 2 · 无头 AI 工作流评测
npm run eval:mock                                              # 零成本离线 Mock 36 题 CI 门禁
npm run eval:perturb                                           # 抗饱和扰动扩题压测（108 题）
npm run eval -- --provider mock --include-regressions --judge  # 带 Repro 回归与 G4 Rubric 校验
EVAL_PROVIDER=openai-compatible npm run eval -- --trials 3 --judge  # 读取 .env 密钥直连线上模型 K=3 评测
EVAL_PROVIDER=mock npm run eval -- --save-baseline evals/reports/base.json
EVAL_PROVIDER=mock npm run eval -- --baseline evals/reports/base.json
```
