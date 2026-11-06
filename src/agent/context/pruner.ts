/** DSH 风格 tool-result pruner:压缩前先裁剪旧的大工具结果。 */

import type { AgentHistoryMessage } from '../../shared/agent-runtime'
import { estimateTokens } from './tokens'

export interface ToolResultPruneResult {
  readonly messages: readonly AgentHistoryMessage[]
  readonly prunedCount: number
  readonly tokensBefore: number
  readonly tokensAfter: number
}

const DEFAULT_MAX_CHARS = 800

export function pruneToolResults(
  messages: readonly AgentHistoryMessage[],
  preserveFrom: number,
  maxChars: number = DEFAULT_MAX_CHARS,
): ToolResultPruneResult {
  let prunedCount = 0
  const next = messages.map((message, index) => {
    if (index >= preserveFrom || message.role !== 'tool' || message.content.length <= maxChars) {
      return message
    }
    prunedCount += 1
    return {
      ...message,
      content: `[tool result pruned: ${message.content.length} chars]`,
    }
  })

  return {
    messages: prunedCount === 0 ? messages : next,
    prunedCount,
    tokensBefore: messages.reduce((sum, message) => sum + estimateTokens(message.content), 0),
    tokensAfter: (prunedCount === 0 ? messages : next).reduce(
      (sum, message) => sum + estimateTokens(message.content),
      0,
    ),
  }
}
