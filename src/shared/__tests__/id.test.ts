import { afterEach, describe, expect, it, vi } from 'vitest'
import { createId } from '../id'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createId', () => {
  it('安全上下文使用 crypto.randomUUID', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'fixed-uuid' })
    expect(createId('scene')).toBe('scene-fixed-uuid')
  })

  it('非安全上下文回退到时间+随机数, 不抛错', () => {
    vi.stubGlobal('crypto', {})
    const id = createId('scene')
    expect(id.startsWith('scene-')).toBe(true)
    expect(id.length).toBeGreaterThan(10)
  })
})
