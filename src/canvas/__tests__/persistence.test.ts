import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../store'
import {
  attachPersistenceSaver,
  createAppCanvasStorage,
  restoreCanvasFromStorage,
  saveDocumentWithResult,
  type StorageWriteResult,
} from '../persistence'
import {
  LocalStorageNamespaceAdapter,
  MemoryStorageAdapter,
  type NamespaceStorageService,
  type StorageLike,
} from '../../shared/persistence'
import { type AttributedTransaction, createHlc } from '../../shared/transaction'
import {
  createEmptyCanvasDocument,
  serializeCanvasDocument,
  type CanvasElement,
  type ShapeElement,
} from '../../shared/element'

/** 构造一个含单个图形元素的测试事务 */
function buildCreateTransaction(element: CanvasElement, index: number): AttributedTransaction {
  return {
    id: `txn-test-${index}`,
    origin: 'user',
    actorId: 'user-test',
    episode: `ep-test-${index}`,
    hlc: createHlc(Date.now(), index),
    operations: [{ kind: 'create', element }],
  }
}

function shape(id: string): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 10, y: 20 },
    size: { width: 100, height: 60 },
    text: '节点',
    style: {},
  }
}

describe('画布刷新恢复链路 (任务 5.3, M1-G)', () => {
  it('事务写入后自动保存, 新 store 启动恢复出相同元素集合', () => {
    const storage = new MemoryStorageAdapter()
    const source = createCanvasStore()
    const detach = attachPersistenceSaver(source, storage)

    source.applyTransaction(buildCreateTransaction(shape('el-1'), 0))
    source.applyTransaction(buildCreateTransaction(shape('el-2'), 1))
    expect(source.getSnapshot().transactions).toHaveLength(2)

    // 模拟页面刷新: 全新 store 从同一存储启动
    const restored = createCanvasStore()
    const result = restoreCanvasFromStorage(restored, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toBeUndefined()
    expect(Object.keys(restored.getDocument().elements)).toEqual(['el-1', 'el-2'])
    expect(restored.getDocument().elements['el-1']).toEqual(shape('el-1'))
    detach()
  })

  it('存储数据损坏时以空画布兜底并返回 warning, 画布仍可继续写入', () => {
    const storage = new MemoryStorageAdapter()
    storage.setRawItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toBeDefined()
    expect(store.getDocument().elements).toEqual({})

    // 兜底后画布保持可用: 新事务可写入
    const applyResult = store.applyTransaction(buildCreateTransaction(shape('el-x'), 0))
    expect(applyResult.affectedIds).toEqual(['el-x'])
  })

  it('schemaVersion 高于当前版本时同样空画布兜底并提示', () => {
    const storage = new MemoryStorageAdapter()
    storage.setRawItem('canvas', 'agentic_canvas_doc', JSON.stringify({ schemaVersion: 999 }))

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.warning).toBeDefined()
    expect(store.getDocument().elements).toEqual({})
  })

  it('结构非法文档 (悬挂连线) 在 reset 校验层被拒, 同样空画布兜底并返回 warning (整改 3.1 联动)', () => {
    const storage = new MemoryStorageAdapter()
    // JSON 合法且 schemaVersion 正确, 但连线引用了不存在的元素: 序列化层不拦截, 由 store.reset 的不变量校验拒绝
    const structuralBroken = JSON.stringify({
      ...createEmptyCanvasDocument(),
      elements: {
        'dangling-conn': {
          id: 'dangling-conn',
          type: 'connector',
          fromId: 'missing-a',
          toId: 'missing-b',
          position: { x: 0, y: 0 },
          size: { width: 10, height: 1 },
          style: {},
        },
      },
    })
    storage.setRawItem('canvas', 'agentic_canvas_doc', structuralBroken)

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toContain('空画布兜底')
    expect(store.getDocument().elements).toEqual({})

    // 兜底后画布仍可用
    const applyResult = store.applyTransaction(buildCreateTransaction(shape('el-after-broken'), 0))
    expect(applyResult.affectedIds).toEqual(['el-after-broken'])
  })

  it('存储中元素缺 position (字段级损坏) 同样被不变量拒绝, 空画布兜底并返回 warning (整改 5.2 联动)', () => {
    const storage = new MemoryStorageAdapter()
    // JSON 合法且 schemaVersion 正确, 但 text 元素缺 position: 反序列化层不拦截,
    // 由 store.reset 的元素级字段校验拒绝, 防止流入渲染层后 undefined 算术崩溃白屏
    const fieldBroken = JSON.stringify({
      ...createEmptyCanvasDocument(),
      elements: {
        'no-position': {
          id: 'no-position',
          type: 'text',
          text: '损坏元素',
          size: { width: 80, height: 20 },
          style: {},
        },
      },
    })
    storage.setRawItem('canvas', 'agentic_canvas_doc', fieldBroken)

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toContain('position')
    expect(result.warning).toContain('空画布兜底')
    expect(store.getDocument().elements).toEqual({})

    // 兜底后画布仍可用
    const applyResult = store.applyTransaction(
      buildCreateTransaction(shape('el-after-field-broken'), 0),
    )
    expect(applyResult.affectedIds).toEqual(['el-after-field-broken'])
  })

  it('键不存在时 restored 为 false 且无 warning', () => {
    const storage = new MemoryStorageAdapter()
    const store = createCanvasStore()
    const initialId = store.getDocument().id

    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(false)
    expect(result.warning).toBeUndefined()
    expect(store.getDocument().id).toBe(initialId)
  })

  it('直接写入损坏文本时 warning 含可读解析原因 (issue #22 真实损坏路径)', () => {
    const storage = new MemoryStorageAdapter()
    // 不经 setItem 的序列化, 直接在最终键写入无法解析的文本
    storage.setRawItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toContain('反序列化')
    expect(result.warning).toContain('JSON')
    expect(store.getDocument().elements).toEqual({})
  })

  it('直接写入合法文档 JSON 时正常恢复且无 warning (不产生回归)', () => {
    const storage = new MemoryStorageAdapter()
    const doc = createEmptyCanvasDocument({ title: '直接写入的文档' })
    storage.setRawItem('canvas', 'agentic_canvas_doc', serializeCanvasDocument(doc))

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(true)
    expect(result.warning).toBeUndefined()
    expect(store.getDocument().title).toBe('直接写入的文档')
  })

  it('瞬态状态变化不触发保存, 只有事务与重置写入存储', () => {
    const storage = new MemoryStorageAdapter()
    const store = createCanvasStore()
    const detach = attachPersistenceSaver(store, storage)

    store.setHighlight(['el-none'])
    store.setFocus('el-none')
    expect(storage.getRawItem('canvas', 'agentic_canvas_doc')).toBeNull()

    store.applyTransaction(buildCreateTransaction(shape('el-1'), 0))
    expect(storage.getRawItem('canvas', 'agentic_canvas_doc')).toContain('el-1')

    detach()
  })
})

/** 可控的浏览器 Storage 替身: 各方法按需抛出指定异常, 其余行为与正常存储一致 */
class ControllableStorage implements StorageLike {
  private readonly map = new Map<string, string>()
  setItemError: (() => unknown) | null = null
  getItemError: (() => unknown) | null = null
  writes = 0

  get length(): number {
    return this.map.size
  }

  getItem(key: string): string | null {
    if (this.getItemError !== null) throw this.getItemError()
    return this.map.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    if (this.setItemError !== null) throw this.setItemError()
    this.writes += 1
    this.map.set(key, value)
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }
}

const quotaError = () => new DOMException('QuotaExceededError', 'QuotaExceededError')
const securityError = () => new DOMException('Access is denied for this document.', 'SecurityError')

describe('本地写入如实上报成败(issue #159)', () => {
  it('写入成功时返回成功, 自动保存把结果交给 onWrite', () => {
    const backend = new ControllableStorage()
    const { storage, unavailableReason } = createAppCanvasStorage(backend)
    expect(unavailableReason).toBeNull()

    const results: StorageWriteResult[] = []
    const store = createCanvasStore()
    const detach = attachPersistenceSaver(store, storage, undefined, (result) =>
      results.push(result),
    )
    store.applyTransaction(buildCreateTransaction(shape('el-1'), 0))
    detach()

    expect(results).toEqual([{ ok: true }])
    expect(storage.getRawItem('canvas', 'agentic_canvas_doc')).toContain('el-1')
  })

  it('setItem 抛出 QuotaExceededError: 返回失败与原因, 不抛异常', () => {
    const backend = new ControllableStorage()
    const { storage } = createAppCanvasStorage(backend)
    backend.setItemError = quotaError

    const results: StorageWriteResult[] = []
    const store = createCanvasStore()
    const detach = attachPersistenceSaver(store, storage, undefined, (result) =>
      results.push(result),
    )
    expect(() => store.applyTransaction(buildCreateTransaction(shape('el-1'), 0))).not.toThrow()
    detach()

    expect(results).toEqual([{ ok: false, kind: 'failed', reason: '浏览器本地存储空间已满' }])
    // 界面里的事务本身不受影响
    expect(Object.keys(store.getDocument().elements)).toEqual(['el-1'])
  })

  it('浏览器把配额错误推迟到下一次访问才抛: 回读时取回异常, 同样判为失败', () => {
    const backend = new ControllableStorage()
    const { storage } = createAppCanvasStorage(backend)
    // setItem 当场不报错, 但没有真正写进去, 直到下一次读取才抛出配额错误
    backend.setItemError = () => {
      backend.getItemError = quotaError
    }

    expect(saveDocumentWithResult(storage, createEmptyCanvasDocument())).toEqual({
      ok: false,
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
    })
  })

  it('既不抛错也没有写进去: 回读对不上, 判为失败', () => {
    const backend = new ControllableStorage()
    const { storage } = createAppCanvasStorage(backend)
    // setItem 静默丢弃
    backend.setItemError = () => undefined

    const result = saveDocumentWithResult(storage, createEmptyCanvasDocument())

    expect(result).toEqual({ ok: false, kind: 'failed', reason: '浏览器没有完成这次本地写入' })
  })

  it('访问本地存储被浏览器拒绝: 按整体不可用上报, 之后不再提示可以重试', () => {
    const backend = new ControllableStorage()
    const { storage } = createAppCanvasStorage(backend)
    backend.setItemError = securityError

    expect(saveDocumentWithResult(storage, createEmptyCanvasDocument())).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('环境里没有 localStorage: 退到内存后端并上报不可用, 应用其余部分照常读写', () => {
    const { storage, unavailableReason } = createAppCanvasStorage()

    expect(unavailableReason).toBe('浏览器禁用了本地存储')
    expect(storage.getRawItem('canvas', 'agentic_canvas_doc')).toBeNull()
    expect(saveDocumentWithResult(storage, createEmptyCanvasDocument())).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('内容已经原样在存储里时不重复写, 并按成功上报', () => {
    const backend = new ControllableStorage()
    const { storage } = createAppCanvasStorage(backend)
    const document = createEmptyCanvasDocument()

    expect(saveDocumentWithResult(storage, document)).toEqual({ ok: true })
    const writesAfterFirstSave = backend.writes
    expect(saveDocumentWithResult(storage, document)).toEqual({ ok: true })

    expect(backend.writes).toBe(writesAfterFirstSave)
  })

  it('未经装配的存储服务写入抛错: 同样带回失败, 不向外抛', () => {
    const throwing: NamespaceStorageService = {
      getRawItem: () => null,
      setRawItem: () => {
        throw quotaError()
      },
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
      clearNamespace: () => undefined,
    }

    expect(saveDocumentWithResult(throwing, createEmptyCanvasDocument())).toEqual({
      ok: false,
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
    })
  })

  it('未经装配的适配器吞掉写入异常: 靠回读核对判为失败', () => {
    const backend = new ControllableStorage()
    backend.setItemError = quotaError
    const storage = new LocalStorageNamespaceAdapter(backend)

    expect(saveDocumentWithResult(storage, createEmptyCanvasDocument())).toEqual({
      ok: false,
      kind: 'failed',
      reason: '浏览器没有完成这次本地写入',
    })
  })
})
