/** 对话历史压缩:旧消息 shadow 成 summary,原始 session 不删除。 */

import type { AgentHistoryMessage } from '../../shared/agent-runtime'
import { estimateTokens, type TokenBudget } from './tokens'

const DEFAULT_KEEP_RECENT_MESSAGES = 6
const TOOL_RESULT_TRUNCATE_AT = 800
const MAX_SUMMARY_ELEMENT_IDS = 24
const ELEMENT_ID_CAPTURE = /(?:^|[^A-Za-z0-9_-])(el-[A-Za-z0-9_-]+)/g

/** DSH 风格:把摘要请求作为最后一条 user message,复用前面的对话 prefix。 */
export const COMPACTION_INSTRUCTION = `You are a compaction engine for this Agentic Canvas conversation. Condense the conversation ABOVE into a structured checkpoint that lets another model resume with no loss of essential context.

Output EXACTLY these Markdown sections, in order. Use terse bullets. Write "(none)" for empty sections.
## Primary Request and Intent
## Canvas State
## Key Technical Concepts
## Files and Code
## Errors and Fixes
## Pending Jobs
## Current Work
## Next Step
## Critical Context

Rules:
- Preserve exact element IDs, positions, dimensions, tool names, and user instructions.
- Do not mention this summarization request or that context was compacted.
- Do not call any tool.
- Output only the checkpoint text.`

export interface CompactionPlan {
  readonly messages: readonly AgentHistoryMessage[]
  readonly summary: string | undefined
  readonly systemSuffix: string | undefined
  readonly compactedMessages: number
  readonly tokensBefore: number
  readonly tokensAfter: number
  /** 压缩/裁剪后仍放不下;ProviderRuntime 不得发送该请求。 */
  readonly overBudget: boolean
  readonly truncatedToolResults: number
  /** 被 summary 覆盖的旧消息;仅供 LLM summarizer 使用。 */
  readonly oldMessages: readonly AgentHistoryMessage[]
}

export interface CompactionOptions {
  readonly budget: TokenBudget
  readonly system?: string
  readonly toolsTokens: number
  /** 当前 turn 的起始索引;此前的历史可以压缩,当前 turn 永远保留。 */
  readonly preserveFrom: number
  readonly summaryMaxTokens?: number
  /** 保留最近多少条旧消息(按 user 边界切),默认 6。 */
  readonly keepRecentMessages?: number
  /** DSH 风格:最少保留的最近 token tail;优先于 keepRecentMessages。 */
  readonly retainTokens?: number
  /** LLM 生成的 summary;提供时替代确定性摘要。 */
  readonly summaryOverride?: string
  /** 摘要取材用的原始消息(未经工具结果裁剪);长度需与 messages 一致。 */
  readonly summarySource?: readonly AgentHistoryMessage[]
  /** provider overflow 恢复:即使未达 threshold 也强制压缩。 */
  readonly force?: boolean
}

export function messagesTokens(messages: readonly AgentHistoryMessage[]): number {
  return messages.reduce((sum, message) => {
    let tokens = estimateTokens(message.content)
    if (message.role === 'assistant' && message.toolCalls !== undefined) {
      tokens += estimateTokens(JSON.stringify(message.toolCalls))
    }
    return sum + tokens
  }, 0)
}

function truncateSummary(summary: string, maxTokens: number): string {
  let next = summary
  while (next !== '' && estimateTokens(next) > maxTokens) {
    next = next.slice(0, Math.max(0, Math.floor(next.length * 0.8)))
  }
  return next
}

function extractElementIds(messages: readonly AgentHistoryMessage[]): string[] {
  const seen = new Set<string>()
  for (const message of messages) {
    const chunks = [message.content]
    if (message.role === 'assistant' && message.toolCalls !== undefined) {
      chunks.push(JSON.stringify(message.toolCalls))
    }
    for (const chunk of chunks) {
      ELEMENT_ID_CAPTURE.lastIndex = 0
      for (const match of chunk.matchAll(ELEMENT_ID_CAPTURE)) {
        const id = match[1]
        if (id === undefined || id === '') continue
        seen.add(id)
        if (seen.size >= MAX_SUMMARY_ELEMENT_IDS) {
          return [...seen]
        }
      }
    }
  }
  return [...seen]
}

function summarizeMessages(messages: readonly AgentHistoryMessage[], maxTokens: number): string {
  const lines: string[] = []
  const elementIds = extractElementIds(messages)
  if (elementIds.length > 0) {
    lines.push(`历史涉及元素: ${elementIds.join(', ')}`)
  }
  for (const message of messages) {
    if (message.role === 'user') {
      lines.push(`用户: ${message.content.slice(0, 300)}`)
    } else if (message.role === 'assistant') {
      if (message.content !== '') lines.push(`Agent: ${message.content.slice(0, 300)}`)
      for (const call of message.toolCalls ?? []) {
        lines.push(`调用工具 ${call.toolName}`)
      }
    } else {
      lines.push(
        `工具结果 ${message.toolCallId}: ${message.content.slice(0, 240)}${message.isError ? '(失败)' : ''}`,
      )
    }
  }

  return truncateSummary(lines.join('\n'), maxTokens)
}

function truncateToolResults(messages: readonly AgentHistoryMessage[]): {
  readonly messages: readonly AgentHistoryMessage[]
  readonly count: number
} {
  let count = 0
  const next = messages.map((message) => {
    if (message.role !== 'tool' || message.content.length <= TOOL_RESULT_TRUNCATE_AT) {
      return message
    }
    count += 1
    return {
      ...message,
      content: `[tool result truncated: ${message.content.length} chars]`,
    }
  })
  return count === 0 ? { messages, count } : { messages: next, count }
}

function isToolPairBalancedAt(messages: readonly AgentHistoryMessage[], index: number): boolean {
  let pending = 0
  for (let cursor = 0; cursor < index; cursor += 1) {
    const message = messages[cursor]
    if (message === undefined) continue
    if (message.role === 'assistant') {
      pending += message.toolCalls?.length ?? 0
    } else if (message.role === 'tool') {
      pending -= 1
      if (pending < 0) return false
    }
  }
  return pending === 0
}

export function planCompaction(
  messages: readonly AgentHistoryMessage[],
  options: CompactionOptions,
): CompactionPlan {
  const systemTokens = options.system === undefined ? 0 : estimateTokens(options.system)
  const before = systemTokens + options.toolsTokens + messagesTokens(messages)
  const pressureExceeded = before > options.budget.thresholdTokens
  const overBudget = before > options.budget.inputLimit
  const canCompact = options.preserveFrom > 0 && (pressureExceeded || options.force === true)
  if (!canCompact) {
    return {
      messages,
      summary: undefined,
      systemSuffix: undefined,
      compactedMessages: 0,
      tokensBefore: before,
      tokensAfter: before,
      overBudget,
      truncatedToolResults: 0,
      oldMessages: [],
    }
  }

  // 优先按 token tail 保留最近历史;退化时按固定消息数
  let recentStart = options.preserveFrom
  if (options.retainTokens !== undefined) {
    let accumulated = 0
    for (let index = options.preserveFrom - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message === undefined) continue
      accumulated += estimateTokens(message.content)
      if (accumulated >= options.retainTokens) {
        recentStart = index
        break
      }
      recentStart = index
    }
    while (recentStart > 0 && messages[recentStart]?.role !== 'user') {
      recentStart -= 1
    }
  } else {
    const recentFloor = Math.max(
      0,
      options.preserveFrom - (options.keepRecentMessages ?? DEFAULT_KEEP_RECENT_MESSAGES),
    )
    recentStart = recentFloor
    while (recentStart > 0 && messages[recentStart]?.role !== 'user') {
      recentStart -= 1
    }
  }

  // overflow 强制压缩:不再保留旧历史 tail,只保留当前 turn
  if (options.force) recentStart = options.preserveFrom
  // 不在 assistant tool-call / tool-result 之间切;必要时把切点前移,多保留几条旧消息
  if (recentStart < 0) recentStart = 0
  while (recentStart > 0 && !isToolPairBalancedAt(messages, recentStart)) {
    recentStart -= 1
  }

  // 摘要取材用原始消息(pruner 只影响请求尾,不该把摘要里的工具结果变成占位符)
  const summarySource =
    options.summarySource !== undefined && options.summarySource.length === messages.length
      ? options.summarySource
      : messages
  const maxSummaryTokens =
    options.summaryMaxTokens ??
    Math.min(1_024, Math.max(64, Math.floor(options.budget.inputLimit / 8)))

  // 切点每次变化都重新构建摘要:保证「被摘要覆盖的」∪「保留的」== 全部消息
  let keptStart = recentStart
  let kept: readonly AgentHistoryMessage[] = messages.slice(keptStart)
  let truncatedToolResults = 0

  // LLM summary 覆盖到 initialCut;切点后移时用确定性摘要补上新增区间,避免这段历史凭空消失
  const initialCut = keptStart
  const buildSummary = (cut: number) => {
    const old = summarySource.slice(0, cut)
    let summary: string
    if (options.summaryOverride === undefined) {
      summary = summarizeMessages(old, maxSummaryTokens)
    } else {
      const span = summarySource.slice(initialCut, cut)
      const extra =
        span.length === 0
          ? ''
          : summarizeMessages(span, Math.max(32, Math.floor(maxSummaryTokens / 2)))
      const baseLimit = Math.max(32, maxSummaryTokens - estimateTokens(extra))
      const base = truncateSummary(options.summaryOverride, baseLimit)
      summary = extra === '' ? base : `${base}\n${extra}`
    }
    const suffix =
      summary === '' ? undefined : `<conversation_summary>\n${summary}\n</conversation_summary>`
    const summaryTokens = suffix === undefined ? 0 : estimateTokens(suffix)
    return {
      old,
      summary,
      suffix,
      fixedTokens: systemTokens + summaryTokens + options.toolsTokens,
    }
  }

  let plan = buildSummary(keptStart)
  let after = plan.fixedTokens + messagesTokens(kept)

  // 兜底 1:裁剪当前可见的大工具结果(保留 tool-call/tool-result 协议对)
  if (after > options.budget.inputLimit) {
    const truncated = truncateToolResults(kept)
    if (truncated.count > 0) {
      kept = truncated.messages
      truncatedToolResults = truncated.count
      after = plan.fixedTokens + messagesTokens(kept)
    }
  }

  // 兜底 2:当前 turn 之前的最近旧消息让位给预算,但必须并入摘要,不能凭空消失。
  // LLM summary(summaryOverride)无法覆盖新并入的区间,此时宁可上报 overBudget。
  if (after > options.budget.inputLimit && options.preserveFrom > keptStart) {
    keptStart = options.preserveFrom
    kept = messages.slice(keptStart)
    plan = buildSummary(keptStart)
    after = plan.fixedTokens + messagesTokens(kept)
  }

  return {
    messages: kept,
    summary: plan.summary === '' ? undefined : plan.summary,
    systemSuffix: plan.suffix,
    compactedMessages: messages.length - kept.length,
    tokensBefore: before,
    tokensAfter: after,
    overBudget: after > options.budget.inputLimit,
    truncatedToolResults,
    oldMessages: plan.old,
  }
}
