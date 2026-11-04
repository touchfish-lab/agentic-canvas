import { describe, expect, it } from 'vitest'
import { resolveTokenBudget } from '../../context/tokens'
import { assembleRequest } from '../request-assembly'

describe('assembleRequest', () => {
  it('冻结 provider/model/tools/messages 并计算 trace 预算', () => {
    const assembled = assembleRequest({
      provider: 'openai-compatible',
      model: 'deepseek-chat',
      system: 'system context',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [
        {
          name: 'create_elements',
          description: 'create',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      contextHash: 'ctx-1',
      budget: resolveTokenBudget('deepseek-chat', { contextWindow: 10_000, outputTokens: 500 }),
    })

    expect(assembled.provider).toBe('openai-compatible')
    expect(assembled.model).toBe('deepseek-chat')
    expect(assembled.toolNames).toEqual(['create_elements'])
    expect(assembled.contextHash).toBe('ctx-1')
    expect(assembled.estimatedTokens).toBeGreaterThan(0)
    expect(assembled.contextWindow).toBe(10_000)
    expect(assembled.outputTokens).toBe(500)
  })
})
