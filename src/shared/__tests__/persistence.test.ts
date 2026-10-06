import { describe, expect, it } from 'vitest'
import {
  appendJournalWithLimit,
  loadDocumentFromStorage,
  MemoryStorageAdapter,
  saveDocumentToStorage,
} from '../persistence'
import { createEmptyCanvasDocument, CURRENT_SCHEMA_VERSION } from '../element'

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
    // 写入损坏的 JSON
    storage.setItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const loaded = loadDocumentFromStorage(storage)
    expect(loaded.warning).toBeDefined()
    expect(loaded.document).toBeDefined()
    expect(loaded.document.elements).toEqual({})
  })
})
