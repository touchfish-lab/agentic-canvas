import { describe, expect, it } from 'vitest'
import { estimateJsonTokens, estimateTokens, resolveTokenBudget } from '../tokens'

describe('token budget', () => {
  it('估算 ASCII 与 CJK token', () => {
    expect(estimateTokens('hello')).toBeGreaterThan(0)
    expect(estimateTokens('你好')).toBe(2)
    expect(estimateTokens('')).toBe(0)
    expect(estimateJsonTokens({ hello: 'world' })).toBeGreaterThan(0)
  })

  it('按模型解析 contextWindow 并保留 output reserve', () => {
    const deepseek = resolveTokenBudget('deepseek-chat')
    expect(deepseek.contextWindow).toBe(128_000)
    expect(deepseek.inputLimit).toBe(128_000 - deepseek.outputTokens)

    const custom = resolveTokenBudget('unknown', { contextWindow: 1_000, outputTokens: 100 })
    expect(custom.inputLimit).toBe(900)
  })
})
