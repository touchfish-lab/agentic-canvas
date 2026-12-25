# Proposal: 修复无头评测框架在真实在线模型与 Judge 模式下的 5 处环境与裁判缺陷

- 关联 Issue：#389
- 涉及模块：`evals/`（不修改 `src/` 主业务代码）

## 为什么做

在使用真实在线模型（例如通过本地 Magpie 网关调用 `copilottencent/deepseek-v4.1-flash`）并开启 `--judge` 运行 35 题无头 AI 工作流评测时，发现了 5 处属于无头评测框架自身而非产品能力的缺陷：

1. Node 无头环境下 `web_search` 等内置工具请求相对路径 `/api/*` 时缺少代理 origin，直接抛出 `Failed to parse URL`；
2. `w4-01`、`w4-03` 及扰动题硬编码的极小 `contextWindowOverride`（`2800` / `3200`）仅适配 Mock，未计入真实模型下系统提示词与 16 个工具 Schema 的约 `9,300` tokens 固定开销，导致第 0 步直接触发预算不足报错；
3. `G4` `--judge` 语义裁判仅收到 Rubric（含内部元素 ID，如 `sel-1`）与最终回复文本（改动回执刻意隐藏内部 ID，展示中文节点名），缺乏 ID ↔ 名称对照与实际画布变更证据，导致多道正确执行的题目被误判 `0/2`；
4. `w2-04`、`w2-07`、`w4-01`、`w6-01` 的 `responseMustContain` 绑定了 Mock 规划器固定模板前缀（如 `矩形「网关接入」`），对真实模型自然中文表述产生误报；
5. `w5-02`（重复连线）、`w5-03`（单节点整理）旨在验证安全校验拒绝非法操作，真实模型被拒绝后优雅提示用户结束，却被评分器 G1 通用规则按「未自纠工具错误」误判失败。

## 改动内容

- 在 `evals/runner.ts` 新增相对 `/api/*` 请求代理作用域包装函数，并在 `evals/cli.ts` 接入，退出或异常时保证恢复 `globalThis.fetch`；
- 在 `evals/runner.ts` 为真实在线 provider 的 `contextWindowOverride` 引入基于实际系统提示词与工具 Schema 固定开销的最小安全窗口计算，保证既不在第 0 步溢出，仍真实触发 50 节点上下文裁剪与 8 轮历史压缩；Mock 路径保持原值不变；
- 在 `evals/graders.ts` 与 `evals/cli.ts` 扩展 `SemanticJudgeFn` 输入，提供初始/终态元素 ID ↔ 名称映射、工具调用摘要与画布前后变化摘要；
- 在 `evals/types.ts` 与 `evals/graders.ts` 新增显式可选的 `allowedUnresolvedToolErrors` 声明，并在 `w5-02` / `w5-03` 精准标注预期拒绝工具与错误码；
- 将 `w2-04`、`w2-07`、`w4-01`、`w6-01` 的 `responseMustContain` 收敛为核对核心实体名称，去掉 Mock 固定模板前缀耦合；
- 在 `evals/__tests__/eval-framework.test.ts` 补充对应单元测试。

## 明确不做（Non-Goals）

- 不修改 `src/` 下主业务代码（含 `receipt-language.ts` 意图识别问题，后续单独建 issue 跟进）；
- 不降低任何用例的健康分下限、不删除必调/禁调工具校验、不放宽选区零误伤与防注入要求。
