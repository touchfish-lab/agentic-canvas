# Design: 无头评测框架真实模型适配与裁判证据增强

## D1. 无头环境相对 `/api/*` 请求重写（`withRelativeApiFetchOrigin`）

- 浏览器环境中 `/api/web-search`、`/api/embeddings` 等相对路径自动解析到同源站点；纯 Node 无头评测环境下 `globalThis.fetch('/api/...')` 会直接抛出 `TypeError: Failed to parse URL`。
- 在 `evals/runner.ts` 导出 `withRelativeApiFetchOrigin(proxyOrigin, run)`：
  - 仅在 `proxyOrigin` 存在时拦截以 `/` 开头（且非 `//`）的相对路径字符串或 `Request`，重写为 `${normalizedOrigin}${input}` 后透传给原始 `fetch`；
  - 对已是完整 `http(s)://` URL 的请求完全透传不做修改；
  - 使用 `try / finally` 严格恢复原始 `globalThis.fetch`。
- `evals/cli.ts` 在开启在线 provider 且 `proxyOrigin` 就绪时通过该包装器运行 `runEvalSuite`。

## D2. 真实 Provider 的上下文压测窗口下限（`resolveEvalContextWindow`）

- Mock provider 不计算 16 个工具 JSON Schema 的序列化开销，因此 `w4-01`（`3200`）与 `w4-03`（`2800`）在 Mock 下可正常运行；但在真实 `ProviderRuntime` 中，基础系统提示与 16 工具 Schema 约占 `9,300` tokens，`inputLimit` 不足时会直接导致第 0 步失败。
- 仅当 `config.runtimeProvider !== undefined`（真实在线 provider）且 `caseSpec.setup.contextWindowOverride !== undefined` 时：
  - 基于紧缩预算下的系统快照估算 `systemTokens`，加上 `estimateJsonTokens(createBuiltinToolRegistry().list())` 得到 `fixedTokens`；
  - 计算目标窗口：`minWindow = fixedTokens + DEFAULT_EVAL_OUTPUT_TOKENS(2048) + REAL_PROVIDER_TURN_RESERVE_TOKENS(2400)`，取 `Math.max(override, minWindow)`。
  - 经验证该窗口约 `13,700` tokens：`resolveCanvasContextBudget` 下 50 节点画布仍被裁剪（目标节点 `el-scale-target-38` 不进入初始上下文，强制调用 `search_elements`），且 `thresholdTokens ≈ 8,700 < 9,800` 使 8 轮历史仍必然触发压缩。
- Mock 路径（`runtimeProvider === undefined`）保持原 `contextWindowOverride` 零改动。

## D3. G4 语义 Judge 结构化证据供给

- 扩展 `SemanticJudgeFn` 入参，新增可选 `canvasEvidence: string`，由 `evals/graders.ts` 构造：
  - 初始/终态画布关键非连线元素的 `id -> label(type)` 对照表（上限 40 项）；
  - 终态连线关系摘要（`fromId(label) -> toId(label)`）；
  - 本次试验调用的工具列表与成功/失败状态；
  - 初始与终态的元素增删改汇总。
- `evals/cli.ts` 的 `createSemanticJudge` 将 `canvasEvidence` 拼入评审提示词，明确告知裁判改动回执默认隐藏内部 ID 而使用节点名称，应结合对照表与实际画布状态判定。

## D4. 预期拒绝型安全用例与自然语言实体断言

- `EvalExpectations` 新增 `allowedUnresolvedToolErrors?: readonly AllowedUnresolvedToolError[]`，支持同时限定 `toolName`、`codes`、`path`、`messagePattern` 与 `matchInput`。
- `evals/graders.ts` 计算 `unresolvedToolErrors` 时，仅当失败步骤完全匹配白名单的全部条件才不计入未自纠错误；同工具同错误码的其他异常（如 `arrange_elements` 传重复 ID、`connect_elements` 传不存在节点）仍严格判失败。
- `w5-02` 严格限定 `connect_elements` + `invalid_params` + `/存在重复连线\s*'pair-a'\s*->\s*'pair-b'/` + 目标入参 `pair-a -> pair-b`；`w5-03` 严格限定 `arrange_elements` + `invalid_params` + `path: '/elementIds'` + `/字段\s*\/elementIds\s*至少需要\s*2\s*项，当前\s*1\s*项/` + 目标入参 `['lonely-text']`。
- `w2-04`、`w2-07`、`w4-01`、`w6-01` 的 `responseMustContain` 移除 Mock 固定前缀 `矩形「...」`，保留核心目标节点名称校验。
