import { describe, expect, it } from 'vitest'
import { deriveSessionDiagnostics } from '../diagnostics'
import type { AgentSessionEvent } from '../types'

function event<T extends Omit<AgentSessionEvent, 'id' | 'at'>>(value: T): AgentSessionEvent {
  return { ...value, id: crypto.randomUUID(), at: Date.now() } as unknown as AgentSessionEvent
}

describe('deriveSessionDiagnostics', () => {
  it('提取最近 request 与 compaction 次数', () => {
    const diagnostics = deriveSessionDiagnostics([
      event({
        kind: 'request',
        turnId: 't1',
        provider: 'openai-compatible',
        model: 'deepseek-chat',
        toolNames: ['create_elements'],
        estimatedTokens: 1500,
        contextWindow: 128000,
        outputTokens: 2048,
      }),
      event({
        kind: 'compaction',
        turnId: 't1',
        summary: 'summary',
        compactedMessages: 4,
        tokensBefore: 2000,
        tokensAfter: 1000,
        shadowedEventIds: [],
      }),
    ])

    expect(diagnostics.request?.model).toBe('deepseek-chat')
    expect(diagnostics.request?.estimatedTokens).toBe(1500)
    expect(diagnostics.compactionCount).toBe(1)
    expect(diagnostics.lastCompactionTokens).toBe(1000)
  })
})
