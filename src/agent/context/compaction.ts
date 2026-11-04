/** 对话历史压缩:旧消息 shadow 成 summary,原始 session 不删除。 */

import type { AgentHistoryMessage } from '../../shared/agent-runtime'
import { estimateTokens, type TokenBudget } from './tokens'

export interface CompactionPlan {
  readonly messages: readonly AgentHistoryMessage[]
  readonly summary: string | undefined
  readonly systemSuffix: string | undefined
  readonly compactedMessages: number
  readonly tokensBefore: number
  readonly tokensAfter: number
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

function summarizeMessages(messages: readonly AgentHistoryMessage[], maxTokens: number): string {
  const lines: string[] = []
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

  let summary = lines.join('\n')
  while (summary !== '' && estimateTokens(summary) > maxTokens) {
    summary = summary.slice(0, Math.max(0, Math.floor(summary.length * 0.8)))
  }
  return summary
}

export function planCompaction(
  messages: readonly AgentHistoryMessage[],
  options: CompactionOptions,
): CompactionPlan {
  const systemTokens = options.system === undefined ? 0 : estimateTokens(options.system)
  const before = systemTokens + options.toolsTokens + messagesTokens(messages)
  const overBudget = before > options.budget.inputLimit
  const canCompact = options.preserveFrom > 0 && overBudget
  if (!canCompact) {
    return {
      messages,
      summary: undefined,
      systemSuffix: undefined,
      compactedMessages: 0,
      tokensBefore: before,
      tokensAfter: before,
    }
  }

  // 保留最近几轮旧消息,但只在 user 边界切,避免拆开 assistant/tool 对
  const recentFloor = Math.max(0, options.preserveFrom - (options.keepRecentMessages ?? 6))
  let recentStart = recentFloor
  while (recentStart < options.preserveFrom && messages[recentStart]?.role !== 'user') {
    recentStart += 1
  }
  if (recentStart >= options.preserveFrom) recentStart = options.preserveFrom

  const old = messages.slice(0, recentStart)
  const kept = messages.slice(recentStart)
  const maxSummaryTokens =
    options.summaryMaxTokens ??
    Math.min(1_024, Math.max(64, Math.floor(options.budget.inputLimit / 8)))
  const summary = summarizeMessages(old, maxSummaryTokens)
  const systemSuffix =
    summary === '' ? undefined : `<conversation_summary>\n${summary}\n</conversation_summary>`
  const after =
    systemTokens +
    (systemSuffix === undefined ? 0 : estimateTokens(systemSuffix)) +
    options.toolsTokens +
    messagesTokens(kept)

  return {
    messages: kept,
    summary: summary === '' ? undefined : summary,
    systemSuffix,
    compactedMessages: old.length,
    tokensBefore: before,
    tokensAfter: after,
  }
}
