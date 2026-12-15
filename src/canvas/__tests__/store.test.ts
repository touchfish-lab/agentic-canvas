import { describe, expect, it, vi } from 'vitest'
import {
  createCanvasStore,
  StoreAttributionError,
  StoreInvariantError,
  StoreOperationError,
} from '../index'
import type {
  AttributedTransaction,
  CanvasDocument,
  CanvasElement,
  CanvasStoreEvent,
  ConnectorElement,
  ShapeElement,
  TextElement,
} from '../../shared'
import { createEmptyCanvasDocument, createHlc } from '../../shared'

describe('CanvasStore 归因字段校验 (任务 5.1, D9)', () => {
  it('缺失 origin 字段的事务必须被拒绝并抛出 StoreAttributionError, 画布状态不变', () => {
    const store = createCanvasStore()
    const invalidTx = {
      id: 'tx-1',
      actorId: 'user-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [],
    } as unknown as AttributedTransaction

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreAttributionError)
    expect(store.getDocument().elements).toEqual({})
  })

  it('非法 origin 字段 (非 user / agent) 必须被拒绝', () => {
    const store = createCanvasStore()
    const invalidTx = {
      id: 'tx-2',
      origin: 'robot',
      actorId: 'user-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [],
    } as unknown as AttributedTransaction

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreAttributionError)
  })

  it('缺失 actorId 或为空字符串的事务必须被拒绝', () => {
    const store = createCanvasStore()
    const invalidTx: AttributedTransaction = {
      id: 'tx-3',
      origin: 'agent',
      actorId: '',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [],
    }

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreAttributionError)
  })

  it('缺失 episode 或为空字符串的事务必须被拒绝', () => {
    const store = createCanvasStore()
    const invalidTx: AttributedTransaction = {
      id: 'tx-4',
      origin: 'agent',
      actorId: 'agent-1',
      episode: '',
      hlc: createHlc(),
      operations: [],
    }

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreAttributionError)
  })

  it('缺失有效 HLC 时间戳的事务必须被拒绝', () => {
    const store = createCanvasStore()
    const invalidTx = {
      id: 'tx-5',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-1',
      operations: [],
    } as unknown as AttributedTransaction

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreAttributionError)
  })

  it('合法归因事务 (origin: agent, actorId, episode, hlc 齐备) 校验通过并记录归因', () => {
    const store = createCanvasStore()
    const validTx: AttributedTransaction = {
      id: 'tx-6',
      origin: 'agent',
      actorId: 'agent-executor',
      episode: 'ep-test-1',
      hlc: createHlc(1759800000000, 1),
      operations: [],
    }

    const res = store.applyTransaction(validTx)
    expect(res.transactionId).toBe('tx-6')
    expect(store.getSnapshot().transactions).toHaveLength(1)
    expect(store.getSnapshot().transactions[0]?.origin).toBe('agent')
  })
})

describe('CanvasStore 事务原子性与回滚 (任务 5.2)', () => {
  it('批次中任一操作失败时整体回滚, 前序操作不生效, 画布状态与提交前一致', () => {
    const store = createCanvasStore()

    const initialText: TextElement = {
      id: 'txt-1',
      type: 'text',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 40 },
      text: '已存在文本',
      style: { fontSize: 14 },
    }

    // 初始合法事务
    store.applyTransaction({
      id: 'tx-init',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-0',
      hlc: createHlc(),
      operations: [{ kind: 'create', element: initialText }],
    })
    expect(store.getDocument().elements['txt-1']).toBeDefined()

    // 构造一个包含两个操作的事务: 第 1 个成功创建 txt-2, 第 2 个操作因为更新不存在的 txt-unknown 失败
    const failingTx: AttributedTransaction = {
      id: 'tx-batch-fail',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'txt-2',
            type: 'text',
            position: { x: 50, y: 50 },
            size: { width: 100, height: 40 },
            text: '临时创建',
            style: {},
          },
        },
        {
          kind: 'update',
          elementId: 'txt-non-existent',
          patch: { text: '不可能成功' },
        },
      ],
    }

    expect(() => store.applyTransaction(failingTx)).toThrow(StoreOperationError)

    // 断言: txt-2 绝对不能残留, 画布只有初始 txt-1, 事务历史未增加
    const elements = store.getDocument().elements
    expect(elements['txt-2']).toBeUndefined()
    expect(elements['txt-1']).toBeDefined()
    expect(store.getSnapshot().transactions).toHaveLength(1)
  })

  it('尝试创建重复 ID 的元素时事务失败并整体回滚', () => {
    const store = createCanvasStore()
    const text: TextElement = {
      id: 'duplicate-id',
      type: 'text',
      position: { x: 10, y: 10 },
      size: { width: 100, height: 30 },
      text: '原元素',
      style: {},
    }
    store.applyTransaction({
      id: 'tx-first',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [{ kind: 'create', element: text }],
    })

    const duplicateTx: AttributedTransaction = {
      id: 'tx-second',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-2',
      hlc: createHlc(),
      operations: [{ kind: 'create', element: text }],
    }

    expect(() => store.applyTransaction(duplicateTx)).toThrow(StoreOperationError)
  })
})

describe('CanvasStore 结构不变量检查与悬挂引用拒绝 (任务 5.3, D8)', () => {
  it('连线引用不存在的 fromId 时被拒绝并整体回滚', () => {
    const store = createCanvasStore()
    const shape: ShapeElement = {
      id: 'shape-1',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 200, y: 100 },
      size: { width: 120, height: 60 },
      text: '节点 1',
      style: {},
    }

    // 单个事务中尝试创建 shape-1 和一个起点悬挂的 connector
    const invalidTx: AttributedTransaction = {
      id: 'tx-dangling-from',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: shape },
        {
          kind: 'create',
          element: {
            id: 'conn-1',
            type: 'connector',
            fromId: 'missing-node-id',
            toId: 'shape-1',
            position: { x: 0, y: 0 },
            size: { width: 0, height: 0 },
            style: {},
          },
        },
      ],
    }

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreInvariantError)
    // 结构校验失败, 事务原子性保证 shape 也未被写入
    expect(store.getDocument().elements).toEqual({})
  })

  it('连线引用不存在的 toId 时被拒绝并整体回滚', () => {
    const store = createCanvasStore()
    const shape: ShapeElement = {
      id: 'shape-1',
      type: 'shape',
      shapeKind: 'circle',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 80 },
      text: '起点',
      style: {},
    }

    const invalidTx: AttributedTransaction = {
      id: 'tx-dangling-to',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: shape },
        {
          kind: 'create',
          element: {
            id: 'conn-1',
            type: 'connector',
            fromId: 'shape-1',
            toId: 'missing-target-id',
            position: { x: 0, y: 0 },
            size: { width: 0, height: 0 },
            style: {},
          },
        },
      ],
    }

    expect(() => store.applyTransaction(invalidTx)).toThrow(StoreInvariantError)
    expect(store.getDocument().elements).toEqual({})
  })

  it('两端均有效的连线可以正常创建并记录', () => {
    const store = createCanvasStore()
    const n1: ShapeElement = {
      id: 'node-a',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 10, y: 10 },
      size: { width: 100, height: 50 },
      text: 'A',
      style: {},
    }
    const n2: ShapeElement = {
      id: 'node-b',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 200, y: 10 },
      size: { width: 100, height: 50 },
      text: 'B',
      style: {},
    }
    const conn: ConnectorElement = {
      id: 'conn-ab',
      type: 'connector',
      fromId: 'node-a',
      toId: 'node-b',
      fromAnchor: 'right',
      toAnchor: 'left',
      position: { x: 110, y: 35 },
      size: { width: 90, height: 1 },
      style: { stroke: '#333' },
    }

    const tx: AttributedTransaction = {
      id: 'tx-valid-connection',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: n1 },
        { kind: 'create', element: n2 },
        { kind: 'create', element: conn },
      ],
    }

    const res = store.applyTransaction(tx)
    expect(res.affectedIds).toEqual(expect.arrayContaining(['node-a', 'node-b', 'conn-ab']))
    expect(Object.keys(store.getDocument().elements)).toHaveLength(3)
  })
})

describe('connector 级联删除机制 (任务 2.4, D8)', () => {
  it('删除被引用的节点时, 相连的 connector 自动级联删除, 消除悬挂引用', () => {
    const store = createCanvasStore()
    const n1: ShapeElement = {
      id: 'box-1',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 0, y: 0 },
      size: { width: 100, height: 50 },
      text: '1',
      style: {},
    }
    const n2: ShapeElement = {
      id: 'box-2',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 200, y: 0 },
      size: { width: 100, height: 50 },
      text: '2',
      style: {},
    }
    const conn: ConnectorElement = {
      id: 'conn-1-2',
      type: 'connector',
      fromId: 'box-1',
      toId: 'box-2',
      position: { x: 100, y: 25 },
      size: { width: 100, height: 1 },
      style: {},
    }

    store.applyTransaction({
      id: 'tx-setup',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-0',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: n1 },
        { kind: 'create', element: n2 },
        { kind: 'create', element: conn },
      ],
    })

    // 用户删除 box-1
    const deleteTx: AttributedTransaction = {
      id: 'tx-delete-box-1',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-del',
      hlc: createHlc(),
      operations: [{ kind: 'delete', elementId: 'box-1' }],
    }

    const res = store.applyTransaction(deleteTx)
    // 级联删除了 conn-1-2
    expect(res.affectedIds).toContain('box-1')
    expect(res.affectedIds).toContain('conn-1-2')

    const elements = store.getDocument().elements
    expect(elements['box-1']).toBeUndefined()
    expect(elements['conn-1-2']).toBeUndefined()
    expect(elements['box-2']).toBeDefined()
  })
})

describe('快照读取与事件订阅 (任务 5.4)', () => {
  it('事务提交后订阅者收到包含事务信息与最新快照的事件', () => {
    const store = createCanvasStore()
    const events: CanvasStoreEvent[] = []
    const unsub = store.subscribe((_snapshot, event) => {
      events.push(event)
    })

    const tx: AttributedTransaction = {
      id: 'tx-sub-1',
      origin: 'user',
      actorId: 'user-main',
      episode: 'ep-sub',
      hlc: createHlc(),
      operations: [
        {
          kind: 'create',
          element: {
            id: 't-sub',
            type: 'text',
            position: { x: 0, y: 0 },
            size: { width: 60, height: 20 },
            text: 'Hello Sub',
            style: {},
          },
        },
      ],
    }

    store.applyTransaction(tx)

    expect(events).toHaveLength(1)
    expect(events[0]?.type).toBe('transaction_applied')
    expect(events[0]?.transaction?.id).toBe('tx-sub-1')
    expect(
      (events[0]?.snapshot.document.elements['t-sub'] as { text?: string } | undefined)?.text,
    ).toBe('Hello Sub')

    // 取消订阅后不再触发
    unsub()
    store.applyTransaction({
      id: 'tx-sub-2',
      origin: 'user',
      actorId: 'user-main',
      episode: 'ep-sub',
      hlc: createHlc(),
      operations: [],
    })
    expect(events).toHaveLength(1)
  })

  it('监听器异常被隔离, 不破坏 store 内部逻辑', () => {
    const store = createCanvasStore()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    store.subscribe(() => {
      throw new Error('Listener crash!')
    })

    expect(() => {
      store.applyTransaction({
        id: 'tx-safe',
        origin: 'user',
        actorId: 'u',
        episode: 'e',
        hlc: createHlc(),
        operations: [],
      })
    }).not.toThrow()

    expect(errSpy).toHaveBeenCalled()
    errSpy.mockRestore()
  })
})

describe('瞬态状态 highlight 与 focus (任务 2.3, D13)', () => {
  it('设置与清除 highlight/focus 触发 transient_changed 事件, 且不进入 document', () => {
    const store = createCanvasStore()
    const events: CanvasStoreEvent[] = []
    store.subscribe((_snapshot, event) => {
      events.push(event)
    })

    store.setHighlight(['elem-1', 'elem-2'])
    expect(store.getSnapshot().highlightedIds).toEqual(['elem-1', 'elem-2'])
    expect(events[0]?.type).toBe('transient_changed')

    store.setFocus('elem-1')
    expect(store.getSnapshot().focusedId).toBe('elem-1')

    store.clearTransientStates()
    expect(store.getSnapshot().highlightedIds).toEqual([])
    expect(store.getSnapshot().focusedId).toBeNull()

    // 确认 document 中没有任何瞬态字段污染
    const docKeys = Object.keys(store.getDocument())
    expect(docKeys).not.toContain('highlightedIds')
    expect(docKeys).not.toContain('focusedId')
  })
})

describe('ToolStorePort 接口兼容性 (D9, 成员 C 接入)', () => {
  it('store.apply 直接满足 ToolStorePort 形状并返回 { transactionId }', () => {
    const store = createCanvasStore()
    const tx: AttributedTransaction = {
      id: 'tx-c-port',
      origin: 'agent',
      actorId: 'tool-executor',
      episode: 'ep-c',
      hlc: createHlc(),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'elem-port',
            type: 'text',
            position: { x: 0, y: 0 },
            size: { width: 50, height: 20 },
            text: 'C port',
            style: {},
          },
        },
      ],
    }

    const portResult = store.apply(tx)
    expect(portResult).toEqual({ transactionId: 'tx-c-port' })
    expect(store.getDocument().elements['elem-port']).toBeDefined()
  })
})

describe('审查整改 3.1~3.4: reset 校验 / 快照深冻结 / 级联删除幂等 / 连线不变量', () => {
  const fixText: TextElement = {
    id: 'fix-txt',
    type: 'text',
    position: { x: 0, y: 0 },
    size: { width: 120, height: 30 },
    text: '整改基准文本',
    style: { fontSize: 14 },
  }
  const fixShape: ShapeElement = {
    id: 'fix-shp',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 200, y: 0 },
    size: { width: 100, height: 60 },
    text: '整改基准图形',
    style: {},
  }
  const fixConn: ConnectorElement = {
    id: 'fix-conn',
    type: 'connector',
    fromId: 'fix-txt',
    toId: 'fix-shp',
    position: { x: 120, y: 15 },
    size: { width: 80, height: 1 },
    style: {},
  }

  /** 建立含 文本+图形+连线 的基准画布 */
  function seedStore() {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-fix-seed',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-fix',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: fixText },
        { kind: 'create', element: fixShape },
        { kind: 'create', element: fixConn },
      ],
    })
    return store
  }

  it('整改 3.1: reset 注入含悬挂引用的文档必须被拒绝, 画布状态保持不变', () => {
    const store = seedStore()
    const brokenDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: { [fixConn.id]: { ...fixConn, fromId: 'missing-node' } },
    }

    expect(() => store.reset(brokenDoc)).toThrow(StoreInvariantError)
    // 原状态完整保留
    expect(store.getDocument().elements['fix-txt']).toBeDefined()
    expect(store.getDocument().elements['fix-conn']).toBeDefined()
  })

  it('整改 3.1: reset 注入自环连线的文档同样被拒绝', () => {
    const store = createCanvasStore()
    const selfLoopDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        [fixText.id]: fixText,
        [fixConn.id]: { ...fixConn, fromId: 'fix-txt', toId: 'fix-txt' },
      },
    }

    expect(() => store.reset(selfLoopDoc)).toThrow(StoreInvariantError)
  })

  it('整改 3.1: reset 注入合法文档正常生效且结果被深层冻结', () => {
    const store = createCanvasStore()
    const validDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: { [fixText.id]: fixText, [fixShape.id]: fixShape },
    }

    store.reset(validDoc)
    expect(store.getDocument().elements['fix-txt']).toBeDefined()
    expect(Object.isFrozen(store.getDocument())).toBe(true)
    expect(Object.isFrozen(store.getDocument().elements['fix-shp'])).toBe(true)
  })

  it('整改 3.1 补齐: 构造函数注入含悬挂引用的文档同样被拒绝 (与 reset 同为文档注入入口)', () => {
    const brokenDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: { [fixConn.id]: { ...fixConn, toId: 'missing-node' } },
    }

    expect(() => createCanvasStore(brokenDoc)).toThrow(StoreInvariantError)
  })

  it('整改 3.2: 事务提交后的元素对象深层冻结, 就地篡改任意嵌套字段抛出 TypeError', () => {
    const store = seedStore()

    const snapshot = store.getSnapshot()
    const el = snapshot.document.elements['fix-txt'] as TextElement
    expect(Object.isFrozen(snapshot.document.elements)).toBe(true)
    expect(Object.isFrozen(el)).toBe(true)
    expect(Object.isFrozen(el.position)).toBe(true)
    expect(Object.isFrozen(el.size)).toBe(true)
    expect(Object.isFrozen(el.style)).toBe(true)
    expect(() => {
      ;(el.position as { x: number }).x = 999
    }).toThrow(TypeError)
    expect(() => {
      ;(el as { text: string }).text = '篡改'
    }).toThrow(TypeError)

    const doc = store.getDocument()
    expect(Object.isFrozen(doc)).toBe(true)
    const shp = doc.elements['fix-shp'] as ShapeElement
    expect(() => {
      ;(shp.size as { width: number }).width = 0
    }).toThrow(TypeError)
  })

  it('整改 3.3: 同一事务内先删节点再显式删除已级联清除的连线, 幂等跳过而非整体回滚', () => {
    const store = seedStore()

    store.applyTransaction({
      id: 'tx-fix-delete',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-fix',
      hlc: createHlc(),
      operations: [
        { kind: 'delete', elementId: 'fix-txt' }, // 级联删除 fix-conn
        { kind: 'delete', elementId: 'fix-conn' }, // 已被级联删除 → 幂等跳过
      ],
    })

    const elements = store.getDocument().elements
    expect(elements['fix-txt']).toBeUndefined()
    expect(elements['fix-conn']).toBeUndefined()
    expect(elements['fix-shp']).toBeDefined()
  })

  it('整改 3.3: 删除从未存在且未被本事务删除的元素仍然拒绝并整体回滚', () => {
    const store = seedStore()

    expect(() =>
      store.applyTransaction({
        id: 'tx-fix-ghost',
        origin: 'user',
        actorId: 'user-1',
        episode: 'ep-fix',
        hlc: createHlc(),
        operations: [{ kind: 'delete', elementId: 'ghost-id' }],
      }),
    ).toThrow(StoreOperationError)
    expect(store.getSnapshot().transactions).toHaveLength(1)
  })

  it('整改 3.4: 自环连线 (fromId === toId) 必须被结构不变量拒绝且事务整体回滚', () => {
    const store = createCanvasStore()

    expect(() =>
      store.applyTransaction({
        id: 'tx-fix-selfloop',
        origin: 'agent',
        actorId: 'agent-1',
        episode: 'ep-fix',
        hlc: createHlc(),
        operations: [
          { kind: 'create', element: fixText },
          { kind: 'create', element: { ...fixConn, fromId: 'fix-txt', toId: 'fix-txt' } },
        ],
      }),
    ).toThrow(StoreInvariantError)
    // 原子性: 前序创建的元素不残留
    expect(store.getDocument().elements['fix-txt']).toBeUndefined()
  })

  it('整改 3.4: 连线端点指向另一条连线必须被拒绝', () => {
    const store = createCanvasStore()

    expect(() =>
      store.applyTransaction({
        id: 'tx-fix-conn2conn',
        origin: 'agent',
        actorId: 'agent-1',
        episode: 'ep-fix',
        hlc: createHlc(),
        operations: [
          { kind: 'create', element: fixText },
          { kind: 'create', element: fixShape },
          { kind: 'create', element: fixConn },
          { kind: 'create', element: { ...fixConn, id: 'fix-conn-2', fromId: 'fix-conn' } },
        ],
      }),
    ).toThrow(StoreInvariantError)
    expect(store.getDocument().elements['fix-txt']).toBeUndefined()
  })
})

describe('审查整改 5.2: 元素级字段完整性不变量', () => {
  const baseTx = (element: unknown): AttributedTransaction =>
    ({
      id: `tx-field-${Math.random().toString(36).slice(2, 8)}`,
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-1',
      hlc: createHlc(),
      operations: [{ kind: 'create', element }],
    }) as AttributedTransaction

  const validText: TextElement = {
    id: 'text-1',
    type: 'text',
    text: 'hello',
    position: { x: 0, y: 0 },
    size: { width: 80, height: 20 },
    style: {},
  }

  const validShape: ShapeElement = {
    id: 'shape-1',
    type: 'shape',
    shapeKind: 'circle',
    position: { x: 100, y: 0 },
    size: { width: 10, height: 10 },
    text: '',
    style: {},
  }

  it('缺 position 的元素在事务提交层被拒绝, 画布保持空', () => {
    const store = createCanvasStore()
    expect(() => store.applyTransaction(baseTx({ ...validText, position: undefined }))).toThrow(
      StoreInvariantError,
    )
    expect(store.getDocument().elements).toEqual({})
  })

  it('position 含 NaN 或 size 为负数被拒绝', () => {
    const store = createCanvasStore()
    expect(() =>
      store.applyTransaction(
        baseTx({ ...validText, id: 'nan-pos', position: { x: Number.NaN, y: 0 } }),
      ),
    ).toThrow(StoreInvariantError)
    expect(() =>
      store.applyTransaction(
        baseTx({ ...validText, id: 'neg-size', size: { width: -10, height: 20 } }),
      ),
    ).toThrow(StoreInvariantError)
    expect(store.getDocument().elements).toEqual({})
  })

  it('text 非字符串在操作层被拒, 非法 shapeKind 在不变量层被拒 (分层防御)', () => {
    const store = createCanvasStore()
    // text 字段损坏: create 操作层即拦截 (StoreOperationError)
    expect(() =>
      store.applyTransaction(baseTx({ ...validText, id: 'bad-text', text: 123 })),
    ).toThrow(StoreOperationError)
    // shapeKind 非法: 操作层不校验, 由提交层不变量拦截 (StoreInvariantError, 审查整改 5.2)
    expect(() =>
      store.applyTransaction(
        baseTx({ ...validShape, shapeKind: 'octagon' as ShapeElement['shapeKind'] }),
      ),
    ).toThrow(StoreInvariantError)
    expect(store.getDocument().elements).toEqual({})
  })

  it('connector 非法锚点与可选 text 非字符串被拒绝, 画布状态不变', () => {
    const store = createCanvasStore()
    store.applyTransaction(baseTx(validText))
    store.applyTransaction(baseTx(validShape))

    const badAnchor = {
      id: 'conn-bad-anchor',
      type: 'connector',
      fromId: 'text-1',
      toId: 'shape-1',
      fromAnchor: 'topLeft',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      style: {},
    }
    expect(() => store.applyTransaction(baseTx(badAnchor))).toThrow(StoreInvariantError)

    const badConnText = {
      id: 'conn-bad-text',
      type: 'connector',
      fromId: 'text-1',
      toId: 'shape-1',
      text: 42,
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      style: {},
    }
    expect(() => store.applyTransaction(baseTx(badConnText))).toThrow(StoreInvariantError)

    expect(Object.keys(store.getDocument().elements)).toEqual(['text-1', 'shape-1'])
  })

  it('reset 注入字段损坏文档同样被拒绝 (构造/reset/事务提交同一收口)', () => {
    const store = createCanvasStore()
    const doc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        broken: { ...validText, id: 'broken', position: null } as unknown as TextElement,
      },
    }
    expect(() => store.reset(doc)).toThrow(StoreInvariantError)
  })

  it('缺 style 或 style 非对象被拒绝, 画布保持空 (审查整改 5.8)', () => {
    const store = createCanvasStore()
    // 缺失 / null: 渲染层对 element.style 整体解引用, 会在渲染期抛 TypeError;
    // 字符串 / 数组: 不抛错, 但 `('x' as any).textAlign` 求值为 undefined, 样式静默失效。
    // 四种取值都属于字段结构性损坏, 同样必须在写入边界拒绝。
    const brokenStyles: ReadonlyArray<[string, unknown]> = [
      ['missing', undefined],
      ['null', null],
      ['string', 'x'],
      ['array', []],
    ]
    for (const [label, style] of brokenStyles) {
      expect(() =>
        store.applyTransaction(baseTx({ ...validText, id: `style-${label}`, style })),
      ).toThrow(StoreInvariantError)
      expect(() =>
        store.applyTransaction(baseTx({ ...validShape, id: `shape-style-${label}`, style })),
      ).toThrow(StoreInvariantError)
    }
    expect(store.getDocument().elements).toEqual({})

    // 构造 / reset 入口与事务提交同一收口
    const brokenDoc: CanvasDocument = {
      ...createEmptyCanvasDocument(),
      elements: {
        broken: { ...validText, id: 'broken', style: undefined } as unknown as TextElement,
      },
    }
    expect(() => createCanvasStore(brokenDoc)).toThrow(StoreInvariantError)
    expect(() => store.reset(brokenDoc)).toThrow(StoreInvariantError)
    expect(store.getDocument().elements).toEqual({})
  })

  it('connector 缺 style 同样被拒绝 (校验位置在 type 分支之前, 三类元素统一适用)', () => {
    // 先建出两端元素, 确保连线被拒的唯一原因是 style 缺失而不是悬挂引用
    const store = createCanvasStore()
    store.applyTransaction(baseTx(validText))
    store.applyTransaction(baseTx(validShape))

    const brokenConnector = {
      id: 'conn-no-style',
      type: 'connector',
      fromId: validText.id,
      toId: validShape.id,
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
    }

    expect(() => store.applyTransaction(baseTx(brokenConnector))).toThrow(StoreInvariantError)
    expect(store.getDocument().elements['conn-no-style']).toBeUndefined()
  })

  it('多元素事务中任一元素非法时整笔回滚, 而非逐元素跳过', () => {
    const store = createCanvasStore()
    const before = store.getDocument()

    // 2 个合法元素 + 1 个缺 style 的元素: 断言「整笔回滚」而非「坏的那个被跳过、好的进去了」
    const mixedTx = {
      ...baseTx({}),
      operations: [
        { kind: 'create', element: { ...validText, id: 'tx-ok-1' } },
        { kind: 'create', element: { ...validShape, id: 'tx-ok-2' } },
        { kind: 'create', element: { ...validText, id: 'tx-bad', style: undefined } },
      ],
    } as AttributedTransaction

    expect(() => store.applyTransaction(mixedTx)).toThrow(StoreInvariantError)
    // 关键: 两个合法元素也不得留下
    expect(store.getDocument().elements['tx-ok-1']).toBeUndefined()
    expect(store.getDocument().elements['tx-ok-2']).toBeUndefined()
    expect(store.getDocument()).toBe(before)
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('三类元素以最小 style: {} 提交均通过 (style 内部字段缺失不阻断)', () => {
    const store = createCanvasStore()
    store.applyTransaction(baseTx(validText))
    store.applyTransaction(baseTx(validShape))
    store.applyTransaction(
      baseTx({
        id: 'conn-min-style',
        type: 'connector',
        fromId: 'text-1',
        toId: 'shape-1',
        position: { x: 0, y: 0 },
        size: { width: 0, height: 0 },
        style: {},
      }),
    )
    expect(Object.keys(store.getDocument().elements)).toEqual([
      'text-1',
      'shape-1',
      'conn-min-style',
    ])
  })

  it('合法最小元素集合通过校验', () => {
    const store = createCanvasStore()
    store.applyTransaction(baseTx(validText))
    store.applyTransaction(baseTx(validShape))
    expect(Object.keys(store.getDocument().elements)).toEqual(['text-1', 'shape-1'])
  })

  it('reset(keepTransactions) 保留事务历史, 默认仍然清空', () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-keep',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-keep',
      hlc: createHlc(),
      operations: [
        {
          kind: 'create',
          element: {
            id: 'txt-keep',
            type: 'text',
            position: { x: 0, y: 0 },
            size: { width: 100, height: 40 },
            text: '保留事务',
            style: {},
          },
        },
      ],
    })
    expect(store.getSnapshot().transactions.length).toBeGreaterThan(0)
    const doc = store.getDocument()

    store.reset(doc, { keepTransactions: true })
    expect(store.getSnapshot().transactions.length).toBeGreaterThan(0)

    store.reset(doc)
    expect(store.getSnapshot().transactions).toEqual([])
  })

  it('update 操作拒绝未知字段或跨元素类型字段注入, 并保持事务原子回滚 (审查项 5.4)', () => {
    const store = createCanvasStore()
    store.applyTransaction(baseTx(validText))
    const beforeDoc = store.getDocument()

    // 1. 注入完全未知字段
    expect(() =>
      store.applyTransaction({
        id: 'tx-unknown-patch',
        origin: 'user',
        actorId: 'user-1',
        episode: 'ep-unknown',
        hlc: createHlc(),
        operations: [
          {
            kind: 'update',
            elementId: 'text-1',
            patch: { injectedKey: 'evil' },
          },
        ],
      }),
    ).toThrow(StoreOperationError)

    // 2. 向 text 元素注入 connector 专属字段 fromId
    expect(() =>
      store.applyTransaction({
        id: 'tx-cross-type-patch',
        origin: 'user',
        actorId: 'user-1',
        episode: 'ep-cross',
        hlc: createHlc(),
        operations: [
          {
            kind: 'update',
            elementId: 'text-1',
            patch: { fromId: 'other' },
          },
        ],
      }),
    ).toThrow(StoreOperationError)

    expect(store.getDocument()).toBe(beforeDoc)
  })

  it('事务删光 scene 全部子元素后自动清理空 scene，同事务先删后建（reflow_scene）则保留 (#283)', () => {
    const store = createCanvasStore()
    const sceneEl: CanvasElement = {
      id: 'scene-1',
      type: 'scene',
      template: 'product-mindmap',
      title: '架构图',
      spec: { template: 'product-mindmap', title: '架构图' },
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 800 },
      style: {},
    }
    const childA: TextElement = { ...validText, id: 'sc-a', sceneId: 'scene-1' }
    const childB: ShapeElement = { ...validShape, id: 'sc-b', sceneId: 'scene-1' }
    store.applyTransaction({
      id: 'tx-create-scene',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-scene',
      hlc: createHlc(),
      operations: [
        { kind: 'create', element: sceneEl },
        { kind: 'create', element: childA },
        { kind: 'create', element: childB },
      ],
    })

    // 1. 同事务先删全部旧子元素再建新子元素（模拟 reflow_scene）：scene-1 必须保留
    const childC: TextElement = { ...validText, id: 'sc-c', sceneId: 'scene-1' }
    store.applyTransaction({
      id: 'tx-reflow-scene',
      origin: 'agent',
      actorId: 'agent-1',
      episode: 'ep-reflow',
      hlc: createHlc(),
      operations: [
        { kind: 'delete', elementId: 'sc-a' },
        { kind: 'delete', elementId: 'sc-b' },
        { kind: 'create', element: childC },
      ],
    })
    expect(store.getDocument().elements['scene-1']).toBeDefined()
    expect(store.getDocument().elements['sc-c']).toBeDefined()

    // 2. 删除最后一个子元素（模拟 Ctrl+A + Delete）：scene-1 自动级联清理，不留空壳
    const res = store.applyTransaction({
      id: 'tx-delete-all-children',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-del',
      hlc: createHlc(),
      operations: [{ kind: 'delete', elementId: 'sc-c' }],
    })
    expect(store.getDocument().elements['sc-c']).toBeUndefined()
    expect(store.getDocument().elements['scene-1']).toBeUndefined()
    expect(res.affectedIds).toContain('scene-1')
  })
})
