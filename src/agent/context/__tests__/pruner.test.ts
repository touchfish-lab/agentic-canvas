import { describe, expect, it } from 'vitest'
import type { AgentHistoryMessage } from '../../../shared/agent-runtime'
import { pruneToolResults } from '../pruner'

describe('pruneToolResults', () => {
  it('只裁剪当前 turn 之前的大工具结果', () => {
    const messages: AgentHistoryMessage[] = [
      { role: 'user', content: '旧' },
      { role: 'assistant', content: '', toolCalls: [{ callId: 'c1', toolName: 'x', input: {} }] },
      { role: 'tool', toolCallId: 'c1', content: '结果'.repeat(1000) },
      { role: 'user', content: '当前' },
      { role: 'assistant', content: '', toolCalls: [{ callId: 'c2', toolName: 'x', input: {} }] },
      { role: 'tool', toolCallId: 'c2', content: '当前结果'.repeat(1000) },
    ]

    const result = pruneToolResults(messages, 3, 100)
    expect(result.prunedCount).toBe(1)
    expect(result.messages[2]?.content).toContain('tool result pruned')
    expect(result.messages[5]?.content.startsWith('当前结果')).toBe(true)
    expect(result.tokensAfter).toBeLessThan(result.tokensBefore)
  })
})
