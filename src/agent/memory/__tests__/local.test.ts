/** LocalLoopMemory per-canvas 持久化。 */

import { beforeEach, describe, expect, it } from 'vitest'
import { LocalLoopMemory } from '../local'
import type { LoopMemoryRecord } from '../types'

const record: LoopMemoryRecord = {
  kind: 'user',
  turnId: 'turn-1',
  text: '记住我',
  at: 1,
}

class TestStorage implements Storage {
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

describe('LocalLoopMemory', () => {
  let storage: TestStorage

  beforeEach(() => {
    storage = new TestStorage()
  })

  it('按 canvasId 隔离并跨实例恢复', () => {
    const a = new LocalLoopMemory('canvas-a', storage)
    a.append(record)
    const b = new LocalLoopMemory('canvas-b', storage)

    expect(new LocalLoopMemory('canvas-a', storage).records()).toEqual([record])
    expect(b.records()).toEqual([])
  })

  it('损坏数据回退为空记忆', () => {
    storage.setItem('ac::agent::memory::v1::broken', '{not-json')
    const memory = new LocalLoopMemory('broken', storage)

    expect(memory.records()).toEqual([])
    expect(() => memory.append(record)).not.toThrow()
  })

  it('clear 删除对应画布的键', () => {
    const memory = new LocalLoopMemory('canvas-clear', storage)
    memory.append(record)
    memory.clear()

    expect(memory.records()).toEqual([])
    expect(storage.getItem('ac::agent::memory::v1::canvas-clear')).toBeNull()
  })
})
