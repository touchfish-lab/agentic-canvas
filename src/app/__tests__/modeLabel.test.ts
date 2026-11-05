import { describe, expect, it } from 'vitest'
import { describeMode } from '../modeLabel'

describe('describeMode', () => {
  it('Mock 模式不带模型名', () => {
    expect(describeMode('Mock')).toBe('Mock 模式')
    expect(describeMode('Mock', 'gpt-4o-mini')).toBe('Mock 模式')
  })

  it('真实 provider 带上模型名', () => {
    expect(describeMode('OpenAI', 'gpt-4o-mini')).toBe('OpenAI · gpt-4o-mini')
    expect(describeMode('Anthropic', ' claude-sonnet-4 ')).toBe('Anthropic · claude-sonnet-4')
  })

  it('未配置模型时明确写默认模型', () => {
    expect(describeMode('OpenAI')).toBe('OpenAI · 默认模型')
    expect(describeMode('OpenAI', '   ')).toBe('OpenAI · 默认模型')
  })
})
