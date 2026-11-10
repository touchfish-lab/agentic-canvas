import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearCanvasPromptQueue,
  consumeFirstCanvasPrompt,
  loadCanvasPromptQueue,
  saveCanvasPromptQueue,
} from '../canvasPromptQueue'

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

describe('canvas prompt queue', () => {
  let storage: MemoryStorage
  beforeEach(() => {
    storage = new MemoryStorage()
  })

  it('按 canvas 持久化并恢复, 清除只影响目标画布', () => {
    saveCanvasPromptQueue(
      'a',
      [
        { id: 1, text: '第一条' },
        { id: 2, text: '第二条' },
      ],
      storage,
    )
    saveCanvasPromptQueue('b', [{ id: 3, text: '另一张' }], storage)
    expect(loadCanvasPromptQueue('a', storage).map((item) => item.text)).toEqual([
      '第一条',
      '第二条',
    ])
    clearCanvasPromptQueue('a', storage)
    expect(loadCanvasPromptQueue('a', storage)).toEqual([])
    expect(loadCanvasPromptQueue('b', storage)).toHaveLength(1)
  })

  it('损坏数据回退为空, 最多保留 8 条', () => {
    storage.setItem('ac::canvas::prompts::v1::bad', '{bad')
    expect(loadCanvasPromptQueue('bad', storage)).toEqual([])
    saveCanvasPromptQueue(
      'many',
      Array.from({ length: 10 }, (_, index) => ({ id: index, text: `${index}` })),
      storage,
    )
    expect(loadCanvasPromptQueue('many', storage)).toHaveLength(8)
    expect(loadCanvasPromptQueue('many', storage)[0]?.text).toBe('2')
  })

  it('消费队首时保留其余队列', () => {
    const prompts = [
      { id: 1, text: '第一条' },
      { id: 2, text: '第二条' },
    ]
    expect(consumeFirstCanvasPrompt(prompts)).toEqual([{ id: 2, text: '第二条' }])
  })
})
