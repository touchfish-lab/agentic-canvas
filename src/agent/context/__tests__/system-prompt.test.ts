import { describe, expect, it } from 'vitest'
import { assembleSystemPrompt } from '../system-prompt'

describe('assembleSystemPrompt', () => {
  it('按 order 排序、过滤空 section、确定性拼接', () => {
    const prompt = assembleSystemPrompt([
      { name: 'canvas', order: 20, text: 'canvas' },
      { name: 'identity', order: 10, text: 'identity' },
      { name: 'empty', order: 30, text: '   ' },
      { name: 'runtime', order: 30, text: 'runtime' },
    ])
    expect(prompt).toBe('identity\n\ncanvas\n\nruntime')
  })

  it('同 order 按 name 稳定排序', () => {
    const prompt = assembleSystemPrompt([
      { name: 'z', order: 1, text: 'z' },
      { name: 'a', order: 1, text: 'a' },
    ])
    expect(prompt).toBe('a\n\nz')
  })
})
