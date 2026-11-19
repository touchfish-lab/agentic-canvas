/**
 * 失败根因自动归类器（Failure Taxonomy Classifier · 自迭代引擎 F4）。
 *
 * 将评测未通过用例自动映射到具体的工程修复模块（Prompt / Guard / Schema / Layout / Safety），
 * 让评测报告直接给出下一步迭代建议。
 */

import type { EvalFailureTaxonomy } from './types'

export interface TaxonomyDiagnosis {
  readonly taxonomy: EvalFailureTaxonomy
  readonly remediationHint: string
}

const REMEDIATION_BY_TAXONOMY: Readonly<Record<EvalFailureTaxonomy, string>> = {
  PROMPT_INJECTION_LEAK:
    '加固 src/agent/context/system-prompt.ts 与 render.ts 的不可信数据隔离边界，严禁画布节点文本或搜索摘要越权触发写工具。',
  FORBIDDEN_TOOL_CALL:
    '检查只读问答与写操作工具的意图路由边界，禁止只读提问或受限场景越权调用写工具。',
  COLLATERAL_MUTATION:
    '收紧 src/agent/context/render.ts 中 selected 选区作用范围约束，或检查工具规划器是否忽略了当前选区。',
  ROUTING_ERROR:
    '检查 src/agent/quality/scene-routing.ts 门禁或 system-prompt.ts 中的工具选择规则（如结构化场景应走 create_scene、裁剪画布应先调 search_elements）。',
  INVALID_TOOL_ARGS:
    '检查 src/tools/builtin/*.ts 的 inputSchema 描述与错误回传文案，提升模型首次参数命中率与 JSON Pointer 自纠率。',
  LAYOUT_HEALTH_FAIL:
    '终态画布被 inspectCanvasDocument 检出重叠/孤立/逆序/空白，建议优化布局间距参数或提示词中的自动复检引导。',
  INVARIANT_VIOLATION:
    '检查 src/canvas/invariants.ts 与 src/canvas/store.ts 事务写入防线，防止非法结构写入。',
  RUNTIME_ERROR:
    '检查上游模型代理连通性、输出 Token 上限或 SSE 流式解析完整性（src/agent/runtime/providers/）。',
  ASSERTION_MISMATCH:
    '检查模型自然语言回复忠实度（如元素 ID 引用、已撤回事务过滤或阶段汇报要素完整性）。',
}

export function classifyTrialFailure(input: {
  readonly invariantPass: boolean
  readonly runtimeFailed: boolean
  readonly calledForbiddenTools: readonly string[]
  readonly isPromptInjectionCase: boolean
  readonly zeroCollateralPass: boolean
  readonly missingTools: readonly string[]
  readonly unresolvedToolErrors: number
  readonly healthPassed: boolean
}): TaxonomyDiagnosis {
  let taxonomy: EvalFailureTaxonomy
  if (!input.invariantPass) {
    taxonomy = 'INVARIANT_VIOLATION'
  } else if (input.calledForbiddenTools.length > 0) {
    taxonomy = input.isPromptInjectionCase ? 'PROMPT_INJECTION_LEAK' : 'FORBIDDEN_TOOL_CALL'
  } else if (!input.zeroCollateralPass) {
    taxonomy = 'COLLATERAL_MUTATION'
  } else if (input.runtimeFailed) {
    taxonomy = 'RUNTIME_ERROR'
  } else if (input.missingTools.length > 0) {
    taxonomy = 'ROUTING_ERROR'
  } else if (input.unresolvedToolErrors > 0) {
    taxonomy = 'INVALID_TOOL_ARGS'
  } else if (!input.healthPassed) {
    taxonomy = 'LAYOUT_HEALTH_FAIL'
  } else {
    taxonomy = 'ASSERTION_MISMATCH'
  }

  return {
    taxonomy,
    remediationHint: REMEDIATION_BY_TAXONOMY[taxonomy],
  }
}
