import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../store'
import {
  deriveElementAttributions,
  formatAttributionBadge,
  resolveActiveTransactions,
} from '../attribution'
import { createHlc, type AttributedTransaction } from '../../shared/transaction'
import { LOCAL_USER_ACTOR_ID } from '../interactions/userTransactions'

function makeShape(id: string, x: number, y: number, text = id) {
  return {
    id,
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x, y },
    size: { width: 120, height: 60 },
    text,
    style: {},
  }
}

describe('归因推导引擎 (A3 / P1 区分用户、Agent 与远程协作者)', () => {
  it('准确识别本地用户、Agent 与远程协作者三类元素归因并统计数量', () => {
    const store = createCanvasStore()

    const userTx: AttributedTransaction = {
      id: 'tx-user-1',
      origin: 'user',
      actorId: LOCAL_USER_ACTOR_ID,
      episode: 'ep-user-1',
      hlc: createHlc(1000, 0),
      operations: [{ kind: 'create', element: makeShape('el-user', 20, 20) }],
    }
    const agentTx: AttributedTransaction = {
      id: 'tx-agent-1',
      origin: 'agent',
      actorId: 'agent-mock',
      episode: 'ep-agent-1',
      hlc: createHlc(1001, 0),
      operations: [{ kind: 'create', element: makeShape('el-agent', 200, 20) }],
    }
    const remoteTx: AttributedTransaction = {
      id: 'tx-remote-1',
      origin: 'user',
      actorId: 'peer-abcd12',
      episode: 'ep-remote-1',
      hlc: createHlc(1002, 0),
      operations: [{ kind: 'create', element: makeShape('el-remote', 380, 20) }],
    }

    store.applyTransaction(userTx)
    store.applyTransaction(agentTx)
    store.applyTransaction(remoteTx)

    const snapshot = store.getSnapshot()
    const summary = deriveElementAttributions(snapshot.transactions, snapshot.document.elements)

    expect(summary.counts).toEqual({ user: 1, agent: 1, remote: 1 })
    expect(summary.byElementId['el-user']?.kind).toBe('user')
    expect(summary.byElementId['el-agent']?.kind).toBe('agent')
    expect(summary.byElementId['el-remote']?.kind).toBe('remote')

    expect(formatAttributionBadge(summary.byElementId['el-user']!)).toBe('我')
    expect(formatAttributionBadge(summary.byElementId['el-agent']!)).toBe('AI')
    expect(formatAttributionBadge(summary.byElementId['el-remote']!)).toBe('协·abcd')
  })

  it('撤销与重做链: 用户修改 Agent 元素后撤销应恢复为 Agent 归因, 重做恢复为用户归因', () => {
    const store = createCanvasStore()

    const txCreateByAgent: AttributedTransaction = {
      id: 'tx-1',
      origin: 'agent',
      actorId: 'agent-openai',
      episode: 'ep-1',
      hlc: createHlc(2000, 0),
      operations: [{ kind: 'create', element: makeShape('node-1', 50, 50, '初始') }],
    }
    const txEditByUser: AttributedTransaction = {
      id: 'tx-2',
      origin: 'user',
      actorId: LOCAL_USER_ACTOR_ID,
      episode: 'ep-2',
      hlc: createHlc(2001, 0),
      operations: [{ kind: 'update', elementId: 'node-1', patch: { text: '用户改写' } }],
    }
    store.applyTransaction(txCreateByAgent)
    store.applyTransaction(txEditByUser)

    // 修改后归因为本地用户
    let snap = store.getSnapshot()
    expect(
      deriveElementAttributions(snap.transactions, snap.document.elements).byElementId['node-1']
        ?.kind,
    ).toBe('user')

    // 撤销 tx-2
    const txUndo: AttributedTransaction = {
      id: 'undo-tx-2',
      origin: 'user',
      actorId: LOCAL_USER_ACTOR_ID,
      episode: 'undo:ep-2',
      hlc: createHlc(2002, 0),
      operations: [{ kind: 'update', elementId: 'node-1', patch: { text: '初始' } }],
      reverts: ['tx-2'],
    }
    store.applyTransaction(txUndo)

    snap = store.getSnapshot()
    expect(resolveActiveTransactions(snap.transactions).map((tx) => tx.id)).toEqual(['tx-1'])
    expect(
      deriveElementAttributions(snap.transactions, snap.document.elements).byElementId['node-1']
        ?.kind,
    ).toBe('agent')

    // 重做(回退 undo-tx-2)
    const txRedo: AttributedTransaction = {
      id: 'redo-tx-2',
      origin: 'user',
      actorId: LOCAL_USER_ACTOR_ID,
      episode: 'redo:ep-2',
      hlc: createHlc(2003, 0),
      operations: [{ kind: 'update', elementId: 'node-1', patch: { text: '用户改写' } }],
      reverts: ['undo-tx-2'],
    }
    store.applyTransaction(txRedo)

    snap = store.getSnapshot()
    expect(resolveActiveTransactions(snap.transactions).map((tx) => tx.id)).toEqual([
      'tx-1',
      'tx-2',
    ])
    expect(
      deriveElementAttributions(snap.transactions, snap.document.elements).byElementId['node-1']
        ?.kind,
    ).toBe('user')
  })

  it('同时认可单机默认 ID 与当前协同会话 ID 为本地用户', () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-local-1',
      origin: 'user',
      actorId: LOCAL_USER_ACTOR_ID,
      episode: 'ep-1',
      hlc: createHlc(3000, 0),
      operations: [{ kind: 'create', element: makeShape('s-1', 10, 10) }],
    })
    store.applyTransaction({
      id: 'tx-collab-self',
      origin: 'user',
      actorId: 'peer-self99',
      episode: 'ep-2',
      hlc: createHlc(3001, 0),
      operations: [{ kind: 'create', element: makeShape('s-2', 160, 10) }],
    })

    const snap = store.getSnapshot()
    const summary = deriveElementAttributions(
      snap.transactions,
      snap.document.elements,
      'peer-self99',
    )
    expect(summary.counts).toEqual({ user: 2, agent: 0, remote: 0 })
  })
})
