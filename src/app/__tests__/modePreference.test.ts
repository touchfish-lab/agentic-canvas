import { describe, expect, it } from 'vitest'
import { AGENT_MODE_KEY, loadAgentMode, resolveAgentMode, saveAgentMode } from '../modePreference'

function fakeStorage(initial: Record<string, string> = {}): {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  data: Record<string, string>
} {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => (key in data ? data[key]! : null),
    setItem: (key, value) => {
      data[key] = value
    },
  }
}

describe('agent 模式偏好', () => {
  it('没有存过时默认 Mock', () => {
    expect(loadAgentMode(fakeStorage())).toEqual({ mode: 'mock' })
  })

  it('保存后可读回', () => {
    const storage = fakeStorage()
    expect(saveAgentMode('real', storage)).toBe(true)
    expect(storage.data[AGENT_MODE_KEY]).toBe('real')
    expect(loadAgentMode(storage)).toEqual({ mode: 'real' })
  })

  it('损坏值回落 Mock 并给出提示', () => {
    const loaded = loadAgentMode(fakeStorage({ [AGENT_MODE_KEY]: 'gpt-5' }))
    expect(loaded.mode).toBe('mock')
    expect(loaded.warning).toBeDefined()
  })

  it('存储读写抛错时不打断启动', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(loadAgentMode(broken).mode).toBe('mock')
    expect(loadAgentMode(broken).warning).toBeDefined()
    expect(saveAgentMode('real', broken)).toBe(false)
  })

  it('选了 real 但环境没有 provider 时仍用 Mock', () => {
    expect(resolveAgentMode('real', false)).toBe('mock')
    expect(resolveAgentMode('real', true)).toBe('real')
    expect(resolveAgentMode('mock', true)).toBe('mock')
  })
})
