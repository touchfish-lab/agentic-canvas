/** 从 AgentSession 派生轻量诊断信息,供面板显示预算/压缩状态。 */

import type { AgentSessionEvent } from './types'

export interface SessionDiagnostics {
  readonly request:
    | {
        readonly provider: string
        readonly model: string
        readonly estimatedTokens: number
        readonly contextWindow: number
      }
    | undefined
  readonly compactionCount: number
  readonly lastCompactionTokens: number | undefined
}

export function deriveSessionDiagnostics(events: readonly AgentSessionEvent[]): SessionDiagnostics {
  let request: SessionDiagnostics['request']
  let compactionCount = 0
  let lastCompactionTokens: number | undefined
  for (const event of events) {
    if (event.kind === 'request') {
      request = {
        provider: event.provider,
        model: event.model,
        estimatedTokens: event.estimatedTokens,
        contextWindow: event.contextWindow,
      }
    } else if (event.kind === 'compaction') {
      compactionCount += 1
      lastCompactionTokens = event.tokensAfter
    }
  }
  return { request, compactionCount, lastCompactionTokens }
}
