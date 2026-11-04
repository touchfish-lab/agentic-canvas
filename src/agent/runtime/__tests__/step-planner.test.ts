import { describe, expect, it } from 'vitest'
import type { AgentHistoryMessage } from '../../../shared/agent-runtime'
import { resolveTokenBudget } from '../../context/tokens'
import { planStep } from '../step-planner'

describe('planStep', () => {
  it('压缩旧历史并把 summary 合入 request.system', () => {
    const messages: AgentHistoryMessage[] = []
    for (let index = 0; index < 8; index += 1) {
      messages.push({ role: 'user', content: `旧问题 ${index} `.repeat(30) })
      messages.push({ role: 'assistant', content: `旧回答 ${index} `.repeat(30) })
    }
    messages.push({ role: 'user', content: '当前' })

    const plan = planStep({
      provider: 'openai-compatible',
      model: 'test',
      messages,
      tools: [],
      system: 'system',
      budget: resolveTokenBudget('test', { contextWindow: 300, outputTokens: 50 }),
      preserveFrom: messages.length - 1,
    })

    expect(plan.compaction.compactedMessages).toBeGreaterThan(0)
    expect(plan.compaction.summary).toBeDefined()
    expect(plan.request.system).toContain('<conversation_summary>')
    expect(plan.request.messages.at(-1)).toEqual({ role: 'user', content: '当前' })
  })
})
