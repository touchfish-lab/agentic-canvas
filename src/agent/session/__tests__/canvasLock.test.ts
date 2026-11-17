import { describe, expect, it } from 'vitest'
import { CanvasAgentLock } from '../canvasLock'

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>()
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
    return [...this.map.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

describe('CanvasAgentLock', () => {
  it('同一画布只允许一个标签页持有, 释放后可接管', () => {
    const storage = new MemoryStorage()
    const a = new CanvasAgentLock('canvas', storage)
    const b = new CanvasAgentLock('canvas', storage)
    expect(a.tryAcquire()).toBe(true)
    expect(b.tryAcquire()).toBe(false)
    expect(b.snapshot()).toMatchObject({ owned: false, owner: a.owner })
    a.release()
    expect(b.tryAcquire()).toBe(true)
    expect(b.snapshot().owned).toBe(true)
  })

  it('过期锁可被其他标签页接管', () => {
    const storage = new MemoryStorage()
    let now = 1_000
    const a = new CanvasAgentLock('canvas', storage, () => now)
    const b = new CanvasAgentLock('canvas', storage, () => now)
    expect(a.tryAcquire()).toBe(true)
    now += 20_001
    expect(b.tryAcquire()).toBe(true)
  })

  it('release 不会删除其他 owner 的锁', () => {
    const storage = new MemoryStorage()
    const a = new CanvasAgentLock('canvas', storage)
    const b = new CanvasAgentLock('canvas', storage)
    expect(a.tryAcquire()).toBe(true)
    b.release()
    expect(a.snapshot().owned).toBe(true)
  })
})
