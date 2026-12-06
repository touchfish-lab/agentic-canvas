import { describe, expect, it } from 'vitest'
import {
  CANVAS_SESSIONS_STORAGE_KEY,
  createCanvasSession,
  saveCanvasSessions,
  type CanvasSessionState,
} from '../canvasSessions'

/** 可控的浏览器 Storage 替身: setItem / removeItem 按需抛出指定异常, 其余行为与正常存储一致 */
class ControllableStorage implements Storage {
  private readonly map = new Map<string, string>()
  setItemError: (() => unknown) | null = null
  removeItemError: (() => unknown) | null = null
  writes = 0

  get length(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }

  removeItem(key: string): void {
    if (this.removeItemError !== null) throw this.removeItemError()
    this.map.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.setItemError !== null) throw this.setItemError()
    this.writes += 1
    this.map.set(key, value)
  }
}

const quotaError = () => new DOMException('QuotaExceededError', 'QuotaExceededError')
const securityError = () => new DOMException('Access is denied for this document.', 'SecurityError')

function twoCanvasState(): CanvasSessionState {
  const first = createCanvasSession('第一张')
  const second = createCanvasSession('第二张')
  return { sessions: [first, second], activeId: second.id }
}

describe('会话列表写入带回成败结果(issue #159)', () => {
  it('写入成功时返回成功, 会话列表落盘', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()

    expect(saveCanvasSessions(state, storage)).toEqual({ ok: true })
    const stored = JSON.parse(
      storage.getItem(CANVAS_SESSIONS_STORAGE_KEY) ?? '',
    ) as CanvasSessionState
    expect(stored.sessions.map((session) => session.title)).toEqual(['第一张', '第二张'])
    expect(stored.activeId).toBe(state.activeId)
  })

  it('setItem 抛出 QuotaExceededError: 返回失败且不抛异常, 内存里的会话状态原样保留', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()
    const before = JSON.stringify(state)
    storage.setItemError = quotaError

    let result: ReturnType<typeof saveCanvasSessions> | undefined
    expect(() => {
      result = saveCanvasSessions(state, storage)
    }).not.toThrow()

    expect(result).toEqual({ ok: false, kind: 'failed', reason: '浏览器本地存储空间已满' })
    expect(JSON.stringify(state)).toBe(before)
    expect(storage.getItem(CANVAS_SESSIONS_STORAGE_KEY)).toBeNull()
  })

  it('访问被浏览器拒绝: 按本地存储整体不可用上报', () => {
    const storage = new ControllableStorage()
    storage.setItemError = securityError

    expect(saveCanvasSessions(twoCanvasState(), storage)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('没有可用的 Storage: 按不可用上报, 不抛异常', () => {
    expect(saveCanvasSessions(twoCanvasState(), null)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('内容已经原样在存储里时不重复写; 内容变了照常写入', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()

    saveCanvasSessions(state, storage)
    expect(storage.writes).toBe(1)

    // 打开页面时会把读出来的同一份内容再写一遍: 那不是新的改动
    expect(saveCanvasSessions(state, storage)).toEqual({ ok: true })
    expect(storage.writes).toBe(1)

    const renamed: CanvasSessionState = {
      ...state,
      sessions: state.sessions.map((session) => ({ ...session, title: `新${session.title}` })),
    }
    expect(saveCanvasSessions(renamed, storage)).toEqual({ ok: true })
    expect(storage.writes).toBe(2)
  })
})
