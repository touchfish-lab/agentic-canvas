import { beforeEach, describe, expect, it } from 'vitest'
import type { CanvasDocument, CanvasElement } from '../../../shared/element'
import type { AttributedTransaction } from '../../../shared/transaction'
import type { ToolCall, ToolExecutionSuccess } from '../../../shared/tool-protocol'
import { buildSessionHistory } from '../history'
import { collectInstructionCreatedIds, retryOutputs } from '../interruption'
import { SessionRecorder } from '../recorder'
import { AgentSession } from '../session'
import { filterValidSessionEvents, saveSessionEvents, trimSessionEventsToLimit } from '../storage'
import type { AgentSessionEvent } from '../types'

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>()
  get length(): number {
    return this.store.size
  }
  clear(): void {
    this.store.clear()
  }
  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.store.delete(key)
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }
}

function makeDoc(elements: readonly CanvasElement[]): CanvasDocument {
  const map: Record<string, CanvasElement> = {}
  for (const el of elements) map[el.id] = el
  return {
    schemaVersion: 1,
    id: 'doc-1',
    title: '测试画布',
    elements: map,
    createdAt: 1,
    updatedAt: 1,
  }
}

function shape(id: string, text: string, x = 0, y = 0): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    text,
    position: { x, y },
    size: { width: 160, height: 60 },
    style: {},
  }
}

function makeTx(
  id: string,
  episode: string,
  operations: AttributedTransaction['operations'],
  reverts?: readonly string[],
): AttributedTransaction {
  return {
    id,
    origin: 'agent',
    actorId: 'agent-main',
    episode,
    hlc: { physical: 100, counter: 1 },
    operations,
    ...(reverts === undefined ? {} : { reverts }),
  }
}

describe('Session / History / Compaction / Interruption 完整性', () => {
  let storage: MemoryStorage

  beforeEach(() => {
    storage = new MemoryStorage()
  })

  it('buildSessionHistory 在 error/turn 边界刷新 assistant，去重重复 callId，并剥离前导与孤立 tool 消息', () => {
    const callA: ToolCall = { callId: 'c1', toolName: 'update_elements', input: { updates: [] } }
    const callB: ToolCall = { callId: 'c2', toolName: 'update_elements', input: { updates: [] } }
    const okRes = (call: ToolCall): ToolExecutionSuccess => ({
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: [],
      summary: 'ok',
    })
    const events: AgentSessionEvent[] = [
      // 前导孤立 tool-result（外部截断残留）
      { id: 'e0', turnId: 't0', at: 1, kind: 'tool-result', call: callA, result: okRes(callA) },
      { id: 'e1', turnId: 't1', at: 2, kind: 'user', text: '更新卡片' },
      // 同一步重复 callId 应去重
      { id: 'e2', turnId: 't1', at: 3, kind: 'tool-call', episode: 'ep1', call: callA },
      { id: 'e3', turnId: 't1', at: 4, kind: 'tool-call', episode: 'ep1', call: callA },
      // error 边界强制刷新 assistant，使 c1 独立补配对，不与后续重试轮 c2 混进同条 assistant
      { id: 'e4', turnId: 't1', at: 5, kind: 'error', message: '中断', retryable: true },
      { id: 'e5', turnId: 't1', at: 6, kind: 'turn', status: 'interrupted' },
      { id: 'e6', turnId: 't2', at: 7, kind: 'tool-call', episode: 'ep2', call: callB },
      // 工具执行中穿插 canvas 撤销观察应推迟到配对 tool-result 之后
      {
        id: 'e7',
        turnId: 'canvas-undo',
        at: 8,
        kind: 'canvas',
        action: 'undo',
        text: '用户撤销了操作',
      },
      { id: 'e8', turnId: 't2', at: 9, kind: 'tool-result', call: callB, result: okRes(callB) },
      // 尾部孤立 tool-result（不属于任何前置 tool-call）
      {
        id: 'e9',
        turnId: 't2',
        at: 10,
        kind: 'tool-result',
        call: { callId: 'orphan', toolName: 'update_elements', input: {} },
        result: { ok: true, toolName: 'update_elements', callId: 'orphan', affectedIds: [] },
      },
    ]

    const history = buildSessionHistory(events)
    expect(history.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'user',
    ])
    const firstAssistant = history[1]
    expect(firstAssistant?.role === 'assistant' ? firstAssistant.toolCalls : []).toHaveLength(1)
    expect(history[2]).toMatchObject({ role: 'tool', toolCallId: 'c1', isError: true })
    expect(history[3]).toMatchObject({
      role: 'assistant',
      toolCalls: [{ callId: 'c2' }],
    })
    expect(history[4]).toMatchObject({ role: 'tool', toolCallId: 'c2' })
    expect(history[5]).toMatchObject({ role: 'user', content: '[画布操作] 用户撤销了操作' })
  })

  it('SessionRecorder 持久化 thinking 元数据与 user.writeMode，并在重新加载后完整还原到 history', () => {
    const session = new AgentSession('thinking-persist', storage)
    const recorder = new SessionRecorder(
      session,
      () => ['n1'],
      () => 'ask',
    )

    recorder.onEvent({ kind: 'turn-started', turnId: 't1', input: '检查画布' })
    recorder.onEvent({ kind: 'thinking-delta', turnId: 't1', text: '先检查节点状态' })
    recorder.onEvent({ kind: 'thinking-done', turnId: 't1' })
    recorder.onEvent({
      kind: 'thinking-meta',
      turnId: 't1',
      toolCallIds: ['call-think-1'],
      reasoningContent: '先检查节点状态',
      signature: 'sig-xyz',
      thinkingBlocks: [{ type: 'thinking', thinking: '先检查节点状态', signature: 'sig-xyz' }],
    })
    const call: ToolCall = { callId: 'call-think-1', toolName: 'inspect_canvas', input: {} }
    recorder.onEvent({ kind: 'tool-started', turnId: 't1', episode: 'ep1', call })
    recorder.onEvent({
      kind: 'tool-finished',
      turnId: 't1',
      call,
      result: { ok: true, toolName: 'inspect_canvas', callId: 'call-think-1', affectedIds: [] },
    })
    recorder.onEvent({ kind: 'turn-finished', turnId: 't1', stopReason: 'completed' })

    const reloaded = new AgentSession('thinking-persist', storage)
    const userEvent = reloaded.events().find((e) => e.kind === 'user')
    expect(userEvent?.kind === 'user' ? userEvent.writeMode : undefined).toBe('ask')

    const history = buildSessionHistory(reloaded.surfaceEvents())
    const assistant = history.find((m) => m.role === 'assistant')
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role === 'assistant') {
      expect(assistant.reasoningContent).toBe('先检查节点状态')
      expect(assistant.thinkingBlocks).toEqual([
        { type: 'thinking', thinking: '先检查节点状态', signature: 'sig-xyz' },
      ])
    }
  })

  it('trimSessionEventsToLimit 与 storage 不把 isSteer 当轮次起点，且单轮超限时保留原指令并保护工具配对', () => {
    const events: AgentSessionEvent[] = [
      { id: 'u-main', turnId: 't1', at: 1, kind: 'user', text: '原始大任务' },
      { id: 'sel-main', turnId: 't1', at: 2, kind: 'selection', selectedIds: ['anchor-1'] },
    ]
    for (let i = 0; i < 600; i += 1) {
      const call: ToolCall = { callId: `c-${i}`, toolName: 'inspect_canvas', input: { i } }
      if (i === 150) {
        events.push({
          id: 'steer-1',
          turnId: 't1',
          at: 10 + i * 2,
          kind: 'user',
          isSteer: true,
          text: '[实时纠偏] 补充说明',
        })
      }
      events.push({
        id: `tc-${i}`,
        turnId: 't1',
        at: 10 + i * 2 + 1,
        kind: 'tool-call',
        episode: 'ep1',
        call,
      })
      events.push({
        id: `tr-${i}`,
        turnId: 't1',
        at: 10 + i * 2 + 2,
        kind: 'tool-result',
        call,
        result: { ok: true, toolName: 'inspect_canvas', callId: call.callId, affectedIds: [] },
      })
    }

    const trimmed = trimSessionEventsToLimit(events, 1000)
    expect(trimmed.length).toBeLessThanOrEqual(1000)
    expect(trimmed[0]).toMatchObject({ id: 'u-main', kind: 'user', text: '原始大任务' })
    expect(trimmed[1]).toMatchObject({
      id: 'sel-main',
      kind: 'selection',
      selectedIds: ['anchor-1'],
    })
    // 第三条起不得是孤立 tool-result，且每个 tool-result 前面都有配对 tool-call
    const seen = new Set<string>()
    for (const item of trimmed) {
      if (item.kind === 'tool-call') seen.add(item.call.callId)
      if (item.kind === 'tool-result') {
        expect(seen.has(item.call.callId)).toBe(true)
      }
    }

    // storage 读写同样保留边界完整性
    expect(saveSessionEvents('trim-safe', events, storage)).toBe(true)
    const filtered = filterValidSessionEvents(events)
    expect(filtered[0]?.id).toBe('u-main')
    expect(filtered[2]?.kind).not.toBe('tool-result')
  })

  it('SessionRecorder compaction 仅遮蔽实际被摘要的旧消息，保留近期轮次与重试原指令，并跳过 durable:false', () => {
    const session = new AgentSession('compaction-scope', storage)
    const recorder = new SessionRecorder(session)

    // 3 轮已完成对话 + 第 4 轮重试
    session.append({ kind: 'user', turnId: 't1', text: '第一轮问题' })
    session.append({ kind: 'assistant', turnId: 't1', text: '第一轮回答' })
    session.append({ kind: 'user', turnId: 't2', text: '第二轮问题' })
    session.append({ kind: 'assistant', turnId: 't2', text: '第二轮回答' })
    session.append({ kind: 'user', turnId: 't3', text: '当前指令' })
    session.append({ kind: 'error', turnId: 't3', message: '失败', retryable: true })
    session.append({ kind: 'turn', turnId: 't3', status: 'failed' })

    // t4 是 t3 的重试轮（没有新 user 事件）
    recorder.onEvent({ kind: 'turn-started', turnId: 't4', input: '当前指令', retry: true })

    // durable: false 的临时降级不得写入 session
    recorder.onEvent({
      kind: 'compaction',
      turnId: 't4',
      summary: 'temporary overflow drop',
      compactedMessages: 4,
      tokensBefore: 0,
      tokensAfter: 0,
      durable: false,
    })
    expect(session.events().filter((e) => e.kind === 'compaction')).toHaveLength(0)

    // 仅摘要前 2 条消息（t1）：t2 与 t3 原始指令都必须保留在 surfaceEvents 中
    recorder.onEvent({
      kind: 'compaction',
      turnId: 't4',
      summary: '第一轮摘要',
      compactedMessages: 2,
      tokensBefore: 5000,
      tokensAfter: 1000,
    })

    const surfaceTexts = session
      .surfaceEvents()
      .map((e) => (e.kind === 'compaction' ? `C:${e.summary}` : 'text' in e ? e.text : e.kind))
    expect(surfaceTexts).toEqual(['C:第一轮摘要', '第二轮问题', '第二轮回答', '当前指令'])
  })

  it('SessionRecorder 将 max_steps 记为 failed+retryable 错误，loop_detected 附带 appliedTransactions，detach 补录已提交事务', () => {
    const session = new AgentSession('guards-and-detach', storage)
    const recorder = new SessionRecorder(session)

    // 1. max_steps
    recorder.onEvent({ kind: 'turn-started', turnId: 't-max', input: '长任务' })
    recorder.onEvent({
      kind: 'guard-triggered',
      turnId: 't-max',
      step: 5,
      reason: 'max_steps',
      message: '已达到最大步数限制',
    })
    recorder.onEvent({ kind: 'turn-finished', turnId: 't-max', stopReason: 'max_steps' })

    const maxErr = session.events().find((e) => e.turnId === 't-max' && e.kind === 'error')
    const maxTurn = session.events().find((e) => e.turnId === 't-max' && e.kind === 'turn')
    expect(maxErr).toMatchObject({
      kind: 'error',
      retryable: true,
      appliedTransactions: 0,
      message: '已达到最大步数限制',
    })
    expect(maxTurn).toMatchObject({ kind: 'turn', status: 'failed', stopReason: 'max_steps' })

    // 2. loop_detected 携带本轮已应用事务数
    recorder.onEvent({ kind: 'turn-started', turnId: 't-loop', input: '修改任务' })
    const tx1 = makeTx('tx-loop-1', 'ep-loop', [{ kind: 'create', element: shape('n1', 'A') }])
    const c1: ToolCall = { callId: 'c-loop-1', toolName: 'create_elements', input: {} }
    recorder.onEvent({ kind: 'tool-started', turnId: 't-loop', episode: 'ep-loop', call: c1 })
    recorder.onEvent({
      kind: 'tool-finished',
      turnId: 't-loop',
      call: c1,
      result: {
        ok: true,
        toolName: 'create_elements',
        callId: 'c-loop-1',
        affectedIds: ['n1'],
        transaction: tx1,
      },
    })
    recorder.onEvent({
      kind: 'guard-triggered',
      turnId: 't-loop',
      step: 3,
      reason: 'loop_detected',
      message: '连续 3 次相同错误',
    })
    recorder.onEvent({ kind: 'turn-finished', turnId: 't-loop', stopReason: 'loop_detected' })
    const loopErr = session.events().find((e) => e.turnId === 't-loop' && e.kind === 'error')
    expect(loopErr).toMatchObject({
      kind: 'error',
      retryable: true,
      appliedTransactions: 1,
    })

    // 3. detach 对账补录已提交 store 但尚未写入 tool-result 的事务
    const detachSession = new AgentSession('detach-reconcile', storage)
    const detachRecorder = new SessionRecorder(detachSession)
    detachRecorder.onEvent({ kind: 'turn-started', turnId: 't-det', input: '切画布测试' })
    detachRecorder.onEvent({ kind: 'episode-started', turnId: 't-det', episode: 'ep-det' })
    const inFlightCall: ToolCall = {
      callId: 'c-inflight',
      toolName: 'create_elements',
      input: { elements: [{ tempId: 'tmp-1', kind: 'shape', text: '已保存' }] },
    }
    detachRecorder.onEvent({
      kind: 'tool-started',
      turnId: 't-det',
      episode: 'ep-det',
      call: inFlightCall,
    })
    const committedTx = makeTx('tx-unrecorded', 'ep-det', [
      { kind: 'create', element: shape('real-1', '已保存') },
    ])
    detachRecorder.detach('切换画布，生成已中断', { storeTransactions: [committedTx] })

    const detEvents = detachSession.events()
    const reconciledResult = detEvents.find(
      (e) => e.kind === 'tool-result' && e.call.callId === 'c-inflight',
    )
    expect(reconciledResult?.kind === 'tool-result' && reconciledResult.result.ok).toBe(true)
    const detErr = detEvents.find((e) => e.kind === 'error')
    expect(detErr?.kind === 'error' ? detErr.message : '').toContain('本轮已应用 1 个事务')
  })

  it('retryOutputs 校验真实文档与 revertedEpisodes，支持 onReplayedTempId 与 delete_elements 部分复用', () => {
    const elA = shape('real-a', '卡片A', 0, 0)
    const elB = shape('real-b', '卡片B', 200, 0)
    const elC = shape('real-c', '卡片C', 400, 0)

    const createCall: ToolCall = {
      callId: 'call-create-1',
      toolName: 'create_elements',
      input: {
        elements: [
          { tempId: 'tmp-old-a', kind: 'shape', text: '卡片A', position: { x: 0, y: 0 } },
          { tempId: 'tmp-old-b', kind: 'shape', text: '卡片B', position: { x: 200, y: 0 } },
        ],
      },
    }
    const delCall: ToolCall = {
      callId: 'call-del-1',
      toolName: 'delete_elements',
      input: { elementIds: ['real-old-1'] },
    }
    const events: AgentSessionEvent[] = [
      { id: 'u1', turnId: 't1', at: 1, kind: 'user', text: '整理并补齐卡片' },
      { id: 'tc1', turnId: 't1', at: 2, kind: 'tool-call', episode: 'ep-1', call: createCall },
      {
        id: 'tr1',
        turnId: 't1',
        at: 3,
        kind: 'tool-result',
        call: createCall,
        result: {
          ok: true,
          toolName: 'create_elements',
          callId: 'call-create-1',
          affectedIds: ['real-a', 'real-b'],
          transaction: makeTx('tx-create', 'ep-1', [
            { kind: 'create', element: elA },
            { kind: 'create', element: elB },
          ]),
        },
      },
      { id: 'tc2', turnId: 't1', at: 4, kind: 'tool-call', episode: 'ep-1', call: delCall },
      {
        id: 'tr2',
        turnId: 't1',
        at: 5,
        kind: 'tool-result',
        call: delCall,
        result: {
          ok: true,
          toolName: 'delete_elements',
          callId: 'call-del-1',
          affectedIds: ['real-old-1'],
          transaction: makeTx('tx-del', 'ep-1', [{ kind: 'delete', elementId: 'real-old-1' }]),
        },
      },
    ]

    // 1. revertedEpisodes 命中时绝不复用，collectInstructionCreatedIds 也返回空
    const revertedReplay = retryOutputs(events, { revertedEpisodes: new Set(['ep-1']) })
    expect(revertedReplay(createCall)).toBeUndefined()
    expect(collectInstructionCreatedIds(events, { revertedEpisodes: new Set(['ep-1']) })).toEqual(
      [],
    )

    // 2. 真实文档中 elB 已被用户手动删除：exact 失效，按项仅复用 elA，将 elB 留在 remaining，并绑定 tmp-new-a -> real-a
    const docAfterDeleteB = makeDoc([elA, elC])
    expect(collectInstructionCreatedIds(events, { document: docAfterDeleteB })).toEqual(['real-a'])
    const bound: Array<[string, string]> = []
    const replay = retryOutputs(events, {
      document: docAfterDeleteB,
      onReplayedTempId: (tempId, realId) => bound.push([tempId, realId]),
    })
    const retryCreateCall: ToolCall = {
      callId: 'call-create-retry',
      toolName: 'create_elements',
      input: {
        elements: [
          { tempId: 'tmp-new-a', kind: 'shape', text: '卡片A', position: { x: 0, y: 0 } },
          { tempId: 'tmp-new-b', kind: 'shape', text: '卡片B', position: { x: 200, y: 0 } },
        ],
      },
    }
    const reusedCreate = replay(retryCreateCall)
    expect(reusedCreate).toBeDefined()
    expect(reusedCreate?.replayedIds).toEqual(['real-a'])
    expect(reusedCreate?.remaining?.input).toEqual({
      elements: [{ tempId: 'tmp-new-b', kind: 'shape', text: '卡片B', position: { x: 200, y: 0 } }],
    })
    // commitItems 前不提前绑定
    expect(bound).toEqual([])
    reusedCreate?.commitItems?.()
    expect(bound).toEqual([['tmp-new-a', 'real-a']])

    // 3. delete_elements 部分复用：real-old-1 已删且不在文档中，real-c 仍在文档中，返回 remaining=[real-c]
    const reusedDel = replay({
      callId: 'call-del-retry',
      toolName: 'delete_elements',
      input: { elementIds: ['real-old-1', 'real-c'] },
    })
    expect(reusedDel).toBeDefined()
    expect(reusedDel?.replayedIds).toEqual(['real-old-1'])
    expect(reusedDel?.remaining?.input).toEqual({ elementIds: ['real-c'] })

    // 若用户撤销了删除让 real-old-1 重新回到画布，则不再复用删除结果
    const docWithRestoredOld = makeDoc([elA, elB, elC, shape('real-old-1', '已撤销恢复')])
    const replayAfterUndo = retryOutputs(events, { document: docWithRestoredOld })
    expect(
      replayAfterUndo({
        callId: 'call-del-after-undo',
        toolName: 'delete_elements',
        input: { elementIds: ['real-old-1'] },
      }),
    ).toBeUndefined()
  })
})
