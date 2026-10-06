import { describe, expect, it } from 'vitest'
import { createMemoryStore } from '../memory-store'
import { ToolExecutionAbort } from '../registry'
import type { AttributedTransaction, CanvasOperation } from '../transaction'

const tx = (operations: readonly CanvasOperation[], id = 'txn-1'): AttributedTransaction => ({
  id,
  origin: 'agent',
  actorId: 'agent-c',
  episode: 'ep-m1',
  hlc: { physical: 1759800000000, counter: 0 },
  operations,
})

const textElement = (id: string, text = '文本'): CanvasOperation => ({
  kind: 'create',
  element: { id, type: 'text', text, position: { x: 0, y: 0 }, size: { width: 10, height: 10 } },
})

describe('内存版 store 适配(任务 1.5:ToolStorePort + 结构不变量最终防线)', () => {
  it('apply 返回 transactionId 与 affectedIds(含全部受影响元素),元素与事务落盘', () => {
    const store = createMemoryStore()
    const result = store.apply(tx([textElement('e1'), textElement('e2')]))
    expect(result.transactionId).toBe('txn-1')
    expect(result.affectedIds).toEqual(['e1', 'e2'])
    expect(store.getElements().size).toBe(2)
    expect(store.getTransactions()).toHaveLength(1)
  })

  it('getDocument 返回 CanvasDocument 形状(schemaVersion 与元素字典)', () => {
    const store = createMemoryStore()
    store.apply(tx([textElement('e1')]))
    const doc = store.getDocument()
    expect(doc.schemaVersion).toBe(1)
    expect(Object.keys(doc.elements)).toContain('e1')
    expect(doc.id).toBe('memory-document')
  })

  it('create 重复 ID 拒绝(store 已有 / 同事务内重复均算)', () => {
    const store = createMemoryStore()
    store.apply(tx([textElement('e1')]))
    expect(() => store.apply(tx([textElement('e1')], 'txn-2'))).toThrow(ToolExecutionAbort)
    expect(() => store.apply(tx([textElement('e2'), textElement('e2')], 'txn-3'))).toThrow(
      /重复|已存在/,
    )
  })

  it('update/delete 目标不存在拒绝', () => {
    const store = createMemoryStore()
    expect(() =>
      store.apply(tx([{ kind: 'update', elementId: 'ghost', patch: { text: '新' } }])),
    ).toThrow(ToolExecutionAbort)
    expect(() => store.apply(tx([{ kind: 'delete', elementId: 'ghost' }]))).toThrow(
      ToolExecutionAbort,
    )
  })

  it('connector 引用不存在的元素拒绝;引用同事务先创建的元素放行', () => {
    const store = createMemoryStore()
    expect(() =>
      store.apply(
        tx([{ kind: 'create', element: { id: 'c1', type: 'connector', fromId: 'x', toId: 'y' } }]),
      ),
    ).toThrow(ToolExecutionAbort)

    // 同事务内先创建端点再创建连线:合法
    store.apply(
      tx([
        textElement('a'),
        textElement('b'),
        { kind: 'create', element: { id: 'c1', type: 'connector', fromId: 'a', toId: 'b' } },
      ]),
    )
    const connector = store.getElements().get('c1')
    expect(connector).toMatchObject({ type: 'connector', fromId: 'a', toId: 'b' })
  })

  it('update 合并 patch、delete 移除元素', () => {
    const store = createMemoryStore()
    store.apply(tx([textElement('e1'), textElement('e2')]))
    store.apply(tx([{ kind: 'update', elementId: 'e1', patch: { text: '更新后的文本' } }], 'txn-2'))
    expect(store.getElements().get('e1')).toMatchObject({ id: 'e1', text: '更新后的文本' })
    store.apply(tx([{ kind: 'delete', elementId: 'e2' }], 'txn-3'))
    expect(store.getElements().has('e2')).toBe(false)
    expect(store.getTransactions()).toHaveLength(3)
  })

  it('事务原子性:任一操作失败则整体拒绝,store 与事务清单均不变', () => {
    const store = createMemoryStore()
    store.apply(tx([textElement('e1')], 'txn-base'))
    const before = store.getElements()

    expect(() => store.apply(tx([textElement('e2'), textElement('e1')], 'txn-bad'))).toThrow(
      ToolExecutionAbort,
    )

    expect(store.getElements().size).toBe(1)
    expect([...store.getElements().keys()]).toEqual([...before.keys()])
    expect(store.getTransactions()).toHaveLength(1)
  })

  it('缺少有效 id 或含未知操作 kind 的事务被拒绝', () => {
    const store = createMemoryStore()
    expect(() => store.apply(tx([{ kind: 'create', element: { type: 'text' } }]))).toThrow(
      ToolExecutionAbort,
    )
    const mysteryOp = { kind: 'mystery', elementId: 'e1' } as unknown as CanvasOperation
    expect(() => store.apply(tx([mysteryOp]))).toThrow(ToolExecutionAbort)
    expect(store.getTransactions()).toHaveLength(0)
  })
})
