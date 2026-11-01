import { describe, expect, it } from 'vitest'
import {
  appendJournalWithLimit,
  loadDocumentFromStorage,
  LocalStorageNamespaceAdapter,
  MemoryStorageAdapter,
  saveDocumentToStorage,
  type StorageLike,
} from '../persistence'
import {
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  CURRENT_SCHEMA_VERSION,
} from '../element'

/** 模拟浏览器 localStorage 的最小桩 (审查整改 4.1: 补 LocalStorageNamespaceAdapter 真实适配器覆盖) */
class MapStorageStub implements StorageLike {
  private readonly map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }
}

describe('分键持久化与命名空间存储 (D6, D12, spec)', () => {
  it('不同命名空间之间的数据读写相互隔离', () => {
    const storage = new MemoryStorageAdapter()
    storage.setItem('canvas', 'state', { active: true })
    storage.setItem('agent_journal', 'state', { runs: 5 })

    expect(storage.getItem('canvas', 'state')).toEqual({ active: true })
    expect(storage.getItem('agent_journal', 'state')).toEqual({ runs: 5 })

    storage.clearNamespace('agent_journal')
    expect(storage.getItem('agent_journal', 'state')).toBeNull()
    expect(storage.getItem('canvas', 'state')).toEqual({ active: true })
  })

  it('执行记录达到条数上限时自动 FIFO 淘汰最早记录 (spec)', () => {
    const existing = [1, 2, 3]
    const updated = appendJournalWithLimit(existing, 4, 3)
    expect(updated).toEqual([2, 3, 4])
  })

  it('正常保存与加载画布文档', () => {
    const storage = new MemoryStorageAdapter()
    const doc = createEmptyCanvasDocument({ title: '测试文档' })

    saveDocumentToStorage(storage, doc)
    const loaded = loadDocumentFromStorage(storage)

    expect(loaded.document.title).toBe('测试文档')
    expect(loaded.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(loaded.warning).toBeUndefined()
  })

  it('存储数据损坏时给出 warning 并安全回退到空文档, 禁止崩溃 (spec)', () => {
    const storage = new MemoryStorageAdapter()
    // 直接在最终键写入损坏文本: 真实世界的损坏数据走这条路径, 不经 setItem 的序列化
    storage.setRawItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const loaded = loadDocumentFromStorage(storage)
    expect(loaded.found).toBe(true)
    expect(loaded.warning).toBeDefined()
    expect(loaded.document.elements).toEqual({})
  })

  it('键不存在时 found 为 false 且无 warning', () => {
    const storage = new MemoryStorageAdapter()

    const loaded = loadDocumentFromStorage(storage)
    expect(loaded.found).toBe(false)
    expect(loaded.warning).toBeUndefined()
    expect(loaded.document.elements).toEqual({})
  })

  it('画布文档以单层文本存储: 直接写入合法文档 JSON 可正常恢复且无 warning', () => {
    const storage = new MemoryStorageAdapter()
    const doc = createEmptyCanvasDocument({ title: '直接写入' })
    storage.setRawItem('canvas', 'agentic_canvas_doc', serializeCanvasDocument(doc))

    const loaded = loadDocumentFromStorage(storage)
    expect(loaded.found).toBe(true)
    expect(loaded.warning).toBeUndefined()
    expect(loaded.document.title).toBe('直接写入')
  })

  it('saveDocumentToStorage 写入的是文档 JSON 本身, 未被额外编码一层', () => {
    const storage = new MemoryStorageAdapter()
    const doc = createEmptyCanvasDocument({ title: '单层' })
    saveDocumentToStorage(storage, doc)

    const raw = storage.getRawItem('canvas', 'agentic_canvas_doc')
    expect(raw).toBe(serializeCanvasDocument(doc))
    // 单层编码: 直接解析即得到文档对象, 而非再套一层字符串
    expect(JSON.parse(raw as string)).toMatchObject({ schemaVersion: CURRENT_SCHEMA_VERSION })
  })
})

describe('LocalStorageNamespaceAdapter 真实适配器 (审查整改 4.1)', () => {
  it('以 ac::命名空间::键 的完整键格式读写底层 Storage, 值经 JSON 序列化往返一致', () => {
    const backend = new MapStorageStub()
    const storage = new LocalStorageNamespaceAdapter(backend)

    storage.setItem('canvas', 'agentic_canvas_doc', { schemaVersion: 1, title: 't' })
    // 底层确实写入了带命名空间前缀的完整键
    expect(backend.getItem('ac::canvas::agentic_canvas_doc')).toBe(
      JSON.stringify({ schemaVersion: 1, title: 't' }),
    )
    expect(storage.getItem('canvas', 'agentic_canvas_doc')).toEqual({
      schemaVersion: 1,
      title: 't',
    })
  })

  it('clearNamespace 只清除目标命名空间的键, 其他命名空间不受影响', () => {
    const storage = new LocalStorageNamespaceAdapter(new MapStorageStub())
    storage.setItem('canvas', 'doc', { a: 1 })
    storage.setItem('agent_journal', 'entries', [1, 2])

    storage.clearNamespace('canvas')

    expect(storage.getItem('canvas', 'doc')).toBeNull()
    expect(storage.getItem('agent_journal', 'entries')).toEqual([1, 2])
  })

  it('removeItem 删除指定键; getItem 读取不存在的键返回 null', () => {
    const backend = new MapStorageStub()
    const storage = new LocalStorageNamespaceAdapter(backend)

    storage.setItem('canvas', 'doc', { a: 1 })
    storage.removeItem('canvas', 'doc')
    expect(storage.getItem('canvas', 'doc')).toBeNull()
  })

  it('getItem 遇损坏内容抛出含键名的错误, 不返回 null 把损坏伪装成键不存在', () => {
    const backend = new MapStorageStub()
    const storage = new LocalStorageNamespaceAdapter(backend)
    backend.setItem('ac::canvas::broken', '###not-json###')

    expect(() => storage.getItem('canvas', 'broken')).toThrow(/命名空间 "canvas", 键 "broken"/)
  })

  it('getRawItem 对损坏内容原样返回, 由调用方判定损坏; 键不存在返回 null', () => {
    const backend = new MapStorageStub()
    const storage = new LocalStorageNamespaceAdapter(backend)

    expect(storage.getRawItem('canvas', 'missing')).toBeNull()

    backend.setItem('ac::canvas::broken', '###not-json###')
    expect(storage.getRawItem('canvas', 'broken')).toBe('###not-json###')
  })

  it('setRawItem 不再序列化, 底层写入的就是传入文本', () => {
    const backend = new MapStorageStub()
    const storage = new LocalStorageNamespaceAdapter(backend)

    storage.setRawItem('canvas', 'doc', '{"schemaVersion":1}')

    expect(backend.getItem('ac::canvas::doc')).toBe('{"schemaVersion":1}')
  })

  it('底层存储抛异常 (如配额耗尽) 时各操作容错不崩溃', () => {
    const throwingBackend = new MapStorageStub()
    throwingBackend.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    const storage = new LocalStorageNamespaceAdapter(throwingBackend)

    expect(() => storage.setItem('canvas', 'doc', { a: 1 })).not.toThrow()
    expect(storage.getItem('canvas', 'doc')).toBeNull()
  })

  it('未提供底层 Storage 且环境无 localStorage 时, 降级为内存适配器仍可读写', () => {
    // Node 22 存在实验性 globalThis.localStorage (未启用 flag 时不可用且 getter 难以常规方式覆盖),
    // 用 defineProperty 确定性模拟无 localStorage 环境, 结束后还原原描述符
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined })
    try {
      const storage = new LocalStorageNamespaceAdapter()
      storage.setItem('canvas', 'doc', { a: 1 })
      expect(storage.getItem('canvas', 'doc')).toEqual({ a: 1 })
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'localStorage', original)
      }
    }
  })
})
