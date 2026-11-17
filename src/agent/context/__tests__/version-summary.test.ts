import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  LOCAL_USER_ACTOR_ID,
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createHlc, type AttributedTransaction } from '../../../shared/transaction'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import type { ToolExecutionContext, ToolStorePort } from '../../../tools/registry'
import { createTempIdScope } from '../../../tools/temp-id'
import { buildCanvasContext } from '../build'
import { renderCanvasContext } from '../render'
import { buildCanvasVersionSummary } from '../version-summary'

function setupCollabScenario() {
  const store = createCanvasStore()
  const loginNote = buildTextElement({ x: 80, y: 80 }, '登录页草稿')
  const tempNote = buildTextElement({ x: 80, y: 180 }, '待清理备注')
  const apiNode = buildShapeElement({ x: 360, y: 80 }, 'rectangle', 'API 网关节点')
  const dbNode = buildShapeElement({ x: 640, y: 80 }, 'rectangle', '数据库节点')
  const wrongNode = buildShapeElement({ x: 640, y: 240 }, 'circle', '误生成节点')

  // 1. 本地用户创建两个文本节点
  store.applyTransaction(buildUserCreateTransaction([loginNote, tempNote], 'ep-local-1'))

  // 2. 远程协作者 Alice 创建 API 网关节点并改写登录页文案
  const remoteTx: AttributedTransaction = {
    id: 'tx-remote-1',
    origin: 'user',
    actorId: 'peer-alice',
    episode: 'ep-remote-1',
    hlc: createHlc(1759800001000, 1),
    operations: [
      { kind: 'create', element: apiNode },
      { kind: 'update', elementId: loginNote.id, patch: { text: '登录与注册页' } },
    ],
  }
  store.applyTransaction(remoteTx)

  // 3. AI Agent 创建数据库节点
  const agentCreateTx: AttributedTransaction = {
    id: 'tx-agent-1',
    origin: 'agent',
    actorId: 'agent-main',
    episode: 'ep-agent-1',
    hlc: createHlc(1759800002000, 1),
    operations: [{ kind: 'create', element: dbNode }],
  }
  store.applyTransaction(agentCreateTx)

  // 4. AI Agent 误创建节点并随即被用户撤销
  const agentWrongTx: AttributedTransaction = {
    id: 'tx-agent-wrong',
    origin: 'agent',
    actorId: 'agent-main',
    episode: 'ep-agent-wrong',
    hlc: createHlc(1759800003000, 1),
    operations: [{ kind: 'create', element: wrongNode }],
  }
  store.applyTransaction(agentWrongTx)
  store.applyTransaction({
    id: 'tx-undo-wrong',
    origin: 'user',
    actorId: LOCAL_USER_ACTOR_ID,
    episode: 'undo:ep-agent-wrong',
    hlc: createHlc(1759800004000, 1),
    operations: [{ kind: 'delete', elementId: wrongNode.id }],
    reverts: [agentWrongTx.id],
  })

  // 5. 本地用户删除「待清理备注」
  store.applyTransaction(buildUserDeleteTransaction([tempNote.id], 'ep-local-delete'))

  return { store, loginNote, tempNote, apiNode, dbNode, wrongNode }
}

describe('多人协同归因上下文与版本总结引擎', () => {
  it('buildCanvasContext 在 HistorySummary 中区分本地用户与远程协作者且保持预算一致', () => {
    const { store } = setupCollabScenario()
    const context = buildCanvasContext(store, {
      localActorIds: new Set([LOCAL_USER_ACTOR_ID]),
      peerNames: { 'peer-alice': 'Alice' },
    })

    const localEntry = context.history.find((item) => item.episode === 'ep-local-1')
    const remoteEntry = context.history.find((item) => item.episode === 'ep-remote-1')
    expect(localEntry?.actorRole).toBe('local-user')
    expect(localEntry?.actorLabel).toBe('本地用户')
    expect(remoteEntry?.actorRole).toBe('remote-user')
    expect(remoteEntry?.actorLabel).toBe('Alice')
    expect(remoteEntry?.actions).toEqual(
      expect.arrayContaining(['新建「API 网关节点」', '修改「登录与注册页」']),
    )
    expect(context.estimatedChars).toBe(renderCanvasContext(context).length)
  })

  it('buildCanvasVersionSummary 重演有效事务、还原已删元素名称、剔除已撤销轮次并隔离存活 ID', () => {
    const { store, loginNote, tempNote, apiNode, dbNode, wrongNode } = setupCollabScenario()
    const summary = buildCanvasVersionSummary(store.getSnapshot(), {
      localActorIds: new Set([LOCAL_USER_ACTOR_ID]),
      peerNames: { 'peer-alice': 'Alice' },
      focus: 'all',
    })

    expect(summary.revertedEpisodeCount).toBe(1)
    expect(summary.activeEpisodeCount).toBe(4)
    expect(summary.liveElementCount).toBe(3)
    expect(summary.liveAttributionCounts).toEqual({
      'local-user': 0,
      'remote-user': 2,
      agent: 1,
    })

    // 已撤销的「误生成节点」不会进入活跃轮次
    expect(summary.episodes.some((ep) => ep.episode === 'ep-agent-wrong')).toBe(false)

    // 被删除的节点在总结中仍能还原出删除前的原始名称
    const deleteEpisode = summary.episodes.find((ep) => ep.episode === 'ep-local-delete')
    expect(deleteEpisode?.summary).toContain('待清理备注')
    expect(deleteEpisode?.changes[0]).toMatchObject({
      action: 'delete',
      elementId: tempNote.id,
      label: '待清理备注',
      isLive: false,
    })

    // liveAffectedIds 严格只包含当前画布仍存活的 ID,杜绝幻觉引用
    expect(summary.liveAffectedIds).toEqual(
      expect.arrayContaining([loginNote.id, apiNode.id, dbNode.id]),
    )
    expect(summary.liveAffectedIds).not.toContain(tempNote.id)
    expect(summary.liveAffectedIds).not.toContain(wrongNode.id)

    // 三方参与统计准确
    const alice = summary.contributors.find((item) => item.actorId === 'peer-alice')
    const agent = summary.contributors.find((item) => item.actorRole === 'agent')
    expect(alice).toMatchObject({ actorLabel: 'Alice', createCount: 1, updateCount: 1 })
    expect(agent).toMatchObject({ actorLabel: 'AI Agent', createCount: 1 })

    expect(summary.reportText).toContain('Alice')
    expect(summary.reportText).toContain('待清理备注')
  })

  it('summarize_canvas_history 只读工具按 focus 返回结构化总结并校验参数', async () => {
    const { store, tempNote } = setupCollabScenario()
    const port: ToolStorePort = {
      apply: (tx) => store.applyTransaction(tx),
      getDocument: () => store.getDocument(),
    }
    const ctx: ToolExecutionContext = {
      actorId: 'agent-main',
      episode: 'ep-summary',
      store: port,
      tempIds: createTempIdScope(() => 'id'),
    }
    const registry = createBuiltinToolRegistry({
      getStoreSnapshot: () => store.getSnapshot(),
      getLocalActorIds: () => new Set([LOCAL_USER_ACTOR_ID]),
      getPeerNames: () => ({ 'peer-alice': 'Alice' }),
    })

    const txCountBefore = store.getSnapshot().transactions.length
    const res = await registry.execute(
      {
        callId: 'sum-1',
        toolName: 'summarize_canvas_history',
        input: { focus: 'report-copy', limitEpisodes: 10 },
      },
      ctx,
    )
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.transaction).toBeUndefined()
      expect(res.summary).toContain('项目汇报文案草稿')
      expect(res.summary).toContain('Alice')
      expect(res.affectedIds).not.toContain(tempNote.id)
    }
    expect(store.getSnapshot().transactions).toHaveLength(txCountBefore)

    const bad = await registry.execute(
      {
        callId: 'sum-bad',
        toolName: 'summarize_canvas_history',
        input: { limitEpisodes: 0 },
      },
      ctx,
    )
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.path).toBe('/limitEpisodes')
  })

  it('用户更新已存在元素后被删除, buildUserUpdateTransaction 不影响历史名称还原', () => {
    const store = createCanvasStore()
    const node = buildTextElement({ x: 0, y: 0 }, '初始标题')
    store.applyTransaction(buildUserCreateTransaction([node], 'ep-c'))
    store.applyTransaction(
      buildUserUpdateTransaction([{ elementId: node.id, patch: { text: '改名后标题' } }], 'ep-u'),
    )
    store.applyTransaction(buildUserDeleteTransaction([node.id], 'ep-d'))

    const summary = buildCanvasVersionSummary(store.getSnapshot())
    const deleteEp = summary.episodes.find((item) => item.episode === 'ep-d')
    expect(deleteEp?.changes[0]?.label).toBe('改名后标题')
    expect(summary.liveAffectedIds).toEqual([])
  })
})
