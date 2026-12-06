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

/** 可控的 Storage 替身: setItem / removeItem 按需抛出指定异常, 其余行为与正常存储一致 */
class FailingStorage extends MemoryStorage {
  setItemError: (() => unknown) | null = null
  removeItemError: (() => unknown) | null = null

  override setItem(key: string, value: string): void {
    if (this.setItemError !== null) throw this.setItemError()
    super.setItem(key, value)
  }

  override removeItem(key: string): void {
    if (this.removeItemError !== null) throw this.removeItemError()
    super.removeItem(key)
  }
}

const quotaError = () => new DOMException('QuotaExceededError', 'QuotaExceededError')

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

  it('setItem 抛出配额错误: 返回失败且不抛异常, 此前存下的队列不被破坏(issue #159)', () => {
    const storage = new FailingStorage()
    saveCanvasPromptQueue('a', [{ id: 1, text: '已存下' }], storage)
    storage.setItemError = quotaError

    let result: ReturnType<typeof saveCanvasPromptQueue> | undefined
    expect(() => {
      result = saveCanvasPromptQueue(
        'a',
        [
          { id: 1, text: '已存下' },
          { id: 2, text: '新增' },
        ],
        storage,
      )
    }).not.toThrow()

    expect(result).toEqual({ ok: false, kind: 'failed', reason: '浏览器本地存储空间已满' })
    expect(loadCanvasPromptQueue('a', storage).map((item) => item.text)).toEqual(['已存下'])
  })

  it('清空队列时 removeItem 失败同样带回失败, 不抛异常; 旧队列原样留在存储里', () => {
    const storage = new FailingStorage()
    saveCanvasPromptQueue('a', [{ id: 1, text: '待发送' }], storage)
    storage.removeItemError = quotaError

    expect(saveCanvasPromptQueue('a', [], storage)).toEqual({
      ok: false,
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
    })
    expect(loadCanvasPromptQueue('a', storage).map((item) => item.text)).toEqual(['待发送'])

    // 本来就没有队列键时, 清空无事可做, 按成功上报
    expect(saveCanvasPromptQueue('never-existed', [], storage)).toEqual({ ok: true })
  })

  it('没有可用的 Storage: 读取得到空队列, 写入按本地存储不可用上报', () => {
    expect(loadCanvasPromptQueue('a', null)).toEqual([])
    expect(saveCanvasPromptQueue('a', [{ id: 1, text: '待发送' }], null)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
    expect(saveCanvasPromptQueue('a', [], null)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })
})
