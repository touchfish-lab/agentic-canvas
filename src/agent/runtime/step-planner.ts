/** 一次 provider step 的规划:预算压缩 + request 组装。 */

import type { AgentHistoryMessage } from '../../shared/agent-runtime'
import type { ToolDefinition } from '../../shared/tool-protocol'
import { planCompaction, type CompactionPlan } from '../context/compaction'
import { pruneToolResults } from '../context/pruner'
import { estimateJsonTokens, type TokenBudget } from '../context/tokens'
import { assembleRequest, type RequestAssembly } from './request-assembly'

export type StepPlanner = (input: StepPlanInput) => StepPlan

export interface StepPlanInput {
  readonly provider: string
  readonly model: string
  readonly messages: readonly AgentHistoryMessage[]
  readonly tools: readonly ToolDefinition[]
  readonly system?: string
  readonly contextHash?: string
  readonly budget: TokenBudget
  readonly preserveFrom: number
  readonly summaryOverride?: string
  readonly forceCompaction?: boolean
}

export interface StepPlan {
  readonly request: RequestAssembly
  readonly compaction: CompactionPlan
  readonly prunedToolResults: number
}

export function planStep(input: StepPlanInput): StepPlan {
  const pruned = pruneToolResults(input.messages, input.preserveFrom)
  const compaction = planCompaction(pruned.messages, {
    budget: input.budget,
    ...(input.system === undefined ? {} : { system: input.system }),
    toolsTokens: estimateJsonTokens(input.tools),
    preserveFrom: input.preserveFrom,
    retainTokens: input.budget.retainTokens,
    // 摘要必须读裁剪前的原始消息,否则摘要里只剩 "[tool result pruned]" 占位符
    summarySource: input.messages,
    ...(input.summaryOverride === undefined ? {} : { summaryOverride: input.summaryOverride }),
    ...(input.forceCompaction === true ? { force: true } : {}),
  })

  const systemParts = [input.system, compaction.systemSuffix].filter(
    (part): part is string => part !== undefined && part !== '',
  )
  const request = assembleRequest({
    provider: input.provider,
    model: input.model,
    ...(systemParts.length === 0 ? {} : { system: systemParts.join('\n\n') }),
    messages: compaction.messages,
    tools: input.tools,
    ...(input.contextHash === undefined ? {} : { contextHash: input.contextHash }),
    budget: input.budget,
  })

  return { request, compaction, prunedToolResults: pruned.prunedCount }
}
