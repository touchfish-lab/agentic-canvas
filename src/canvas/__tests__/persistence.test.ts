import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../store'
import { attachPersistenceSaver, restoreCanvasFromStorage } from '../persistence'
import { MemoryStorageAdapter } from '../../shared/persistence'
import { type AttributedTransaction, createHlc } from '../../shared/transaction'
import type { CanvasElement, ShapeElement } from '../../shared/element'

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
    storage.setItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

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
    storage.setItem('canvas', 'agentic_canvas_doc', JSON.stringify({ schemaVersion: 999 }))

    const store = createCanvasStore()
    const result = restoreCanvasFromStorage(store, storage)

    expect(result.warning).toBeDefined()
    expect(store.getDocument().elements).toEqual({})
  })

  it('存储为空时不重置初始文档, 返回 restored false', () => {
    const storage = new MemoryStorageAdapter()
    const store = createCanvasStore()
    const initialId = store.getDocument().id

    const result = restoreCanvasFromStorage(store, storage)

    expect(result.restored).toBe(false)
    expect(result.warning).toBeUndefined()
    expect(store.getDocument().id).toBe(initialId)
  })

  it('瞬态状态变化不触发保存, 只有事务与重置写入存储', () => {
    const storage = new MemoryStorageAdapter()
    const store = createCanvasStore()
    const detach = attachPersistenceSaver(store, storage)

    store.setHighlight(['el-none'])
    store.setFocus('el-none')
    expect(storage.getItem<string>('canvas', 'agentic_canvas_doc')).toBeNull()

    store.applyTransaction(buildCreateTransaction(shape('el-1'), 0))
    expect(storage.getItem<string>('canvas', 'agentic_canvas_doc')).toContain('el-1')

    detach()
  })
})
