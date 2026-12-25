/**
 * 组装层工具桥接测试(#27):
 * - A 的 CanvasStore 适配为 C 的 ToolStorePort;
 * - 预期内的 store 拒绝映射为 execution_failed(不是 internal_error);
 * - 失败不残留 episode 级 tempId 绑定,同一 episode 可重试。
 */

import { describe, expect, it } from 'vitest'
import { retryOutputs } from '../../agent/session/interruption'
import { getAssemblyBridge } from '../../agent/panel/useAgentHarness'
import { createAppAssembly } from '../assembly'
import { createCanvasStore } from '../../canvas/store'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'
import { StoreInvariantError } from '../../canvas/errors'
import type { ToolCall } from '../../shared/tool-protocol'

const call: ToolCall = {
  callId: 'call-1',
  toolName: 'create_elements',
  input: {
    elements: [
      {
        kind: 'text',
        tempId: 'tmp-assembly-retry',
        position: { x: 10, y: 10 },
        size: { width: 120, height: 40 },
        text: '组装层测试',
      },
    ],
  },
}

describe('createAppAssembly(#27)', () => {
  it('store 拒绝返回 execution_failed, 且失败不残留 tempId, 可重试成功', async () => {
    const store = createCanvasStore()
    const originalApply = store.applyTransaction.bind(store)
    let shouldReject = true

    // 模拟 A 的结构不变量拒绝:第一次 apply 抛 StoreInvariantError, 之后恢复正常
    store.applyTransaction = (transaction) => {
      if (shouldReject) {
        shouldReject = false
        throw new StoreInvariantError('模拟 store 结构不变量拒绝')
      }
      return originalApply(transaction)
    }

    const { panelDeps } = createAppAssembly(store)

    const first = await panelDeps.executeTool(call, 'ep-assembly')
    expect(first.ok).toBe(false)
    if (!first.ok) {
      expect(first.code).toBe('execution_failed')
      expect(first.message).toContain('模拟 store 结构不变量拒绝')
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

    // 同一 episode、同一 tempId 重试:若失败路径残留绑定, 这里会变成 invalid_params
    const retry = await panelDeps.executeTool({ ...call, callId: 'call-2' }, 'ep-assembly')
    expect(retry.ok).toBe(true)
    if (retry.ok) {
      expect(retry.affectedIds).toHaveLength(1)
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
  })

  it.each([
    [{}, '需求 → 设计'],
    [{ arrowStart: true, arrowEnd: false }, '设计 → 需求'],
    [{ arrowStart: true, arrowEnd: true }, '需求 ↔ 设计'],
    [{ arrowEnd: false }, '需求 — 设计'],
  ] as const)('删除审批显示与画布一致的连线方向 %j', (style, label) => {
    const store = createCanvasStore()
    const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '需求')
    const b = buildShapeElement({ x: 240, y: 0 }, 'rectangle', '设计')
    const edge = { ...buildConnectorElement(a, b, 'auto', 'auto'), style }
    store.applyTransaction(buildUserCreateTransaction([a, b, edge]))
    store.setSelection([a.id])
    const { panelDeps } = createAppAssembly(store)
    expect(panelDeps.selectionEdges?.()?.get(edge.id)).toBe(label)
  })

  it('panelDeps.context 从真实 store 生成画布上下文', () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'ctx-tx',
      origin: 'user',
      actorId: 'user-1',
      episode: 'ep-ctx',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'ctx-elem',
            type: 'text',
            position: { x: 10, y: 20 },
            size: { width: 200, height: 50 },
            text: '上下文元素',
            style: {},
          },
        },
      ],
    })

    const { panelDeps } = createAppAssembly(store)
    const context = panelDeps.context?.()

    expect(context?.text).toContain('<canvas_context>')
    expect(context?.text).toContain('上下文元素')
    expect(context?.text).not.toContain('schemaVersion')
  })

  it('切换到另一张画布后,同一 episode 的后续工具调用被拒,不污染新画布', async () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)

    const first = await panelDeps.executeTool(call, 'ep-switch')
    expect(first.ok).toBe(true)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    // 模拟 App 切换画布:store.reset 会把文档换成另一份
    store.reset()

    const second = await panelDeps.executeTool(
      {
        ...call,
        callId: 'call-switch-2',
        input: {
          elements: [
            {
              kind: 'text',
              tempId: 'tmp-assembly-switch-2',
              position: { x: 10, y: 10 },
              size: { width: 120, height: 40 },
              text: '切画布后不应写入',
            },
          ],
        },
      },
      'ep-switch',
    )
    expect(second.ok).toBe(false)
    if (!second.ok) {
      expect(second.message).toContain('画布已切换')
    }
    // 新画布保持为空:旧画布的工具事务没有落进来
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

    // 新 episode(新画布上的新指令)可以正常写入
    const fresh = await panelDeps.executeTool({ ...call, callId: 'call-switch-3' }, 'ep-fresh')
    expect(fresh.ok).toBe(true)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
  })

  it('onHighlight 写入同一个 store 的 highlight/focus 瞬态', () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)

    panelDeps.onHighlight(['elem-1'])

    expect(store.getSnapshot().highlightedIds).toEqual(['elem-1'])
    expect(store.getSnapshot().focusedId).toBe('elem-1')
  })

  it('summarize_canvas_history 读取真实 store 事务历史并区分协作者', async () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'tx-collab-1',
      origin: 'user',
      actorId: 'peer-bob',
      episode: 'ep-collab-bob',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'bob-node',
            type: 'text',
            position: { x: 40, y: 40 },
            size: { width: 160, height: 48 },
            text: 'Bob 新增节点',
            style: {},
          },
        },
      ],
    })

    const { panelDeps } = createAppAssembly(store, {
      getPeerNames: () => ({ 'peer-bob': 'Bob' }),
    })

    const result = await panelDeps.executeTool(
      {
        callId: 'sum-assembly',
        toolName: 'summarize_canvas_history',
        input: { focus: 'who-changed-what' },
      },
      'ep-summary-check',
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.summary).toContain('Bob')
      expect(result.affectedIds).toContain('bob-node')
    }
  })
})

it('重试不重复创建时，新 episode 可用已提交结果的真实 ID更新同一元素', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const first = await panelDeps.executeTool(call, 'before')
  if (!first.ok) throw new Error(first.message)
  const replay = retryOutputs([
    { id: 'result', at: 1, turnId: 'first', kind: 'tool-result', call, result: first },
  ])
  const prior = replay({
    ...call,
    callId: 'retried',
    input: JSON.parse(
      JSON.stringify(call.input).replace('tmp-assembly-retry', 'tmp-new'),
    ) as ToolCall['input'],
  })?.result
  expect(prior?.transaction).toBeUndefined()
  expect(prior?.affectedIds).toEqual(first.affectedIds)
  const second = await panelDeps.executeTool(
    {
      toolName: 'update_elements',
      callId: 'edit',
      input: { updates: [{ elementId: prior?.affectedIds[0], text: '已接续' }] },
    },
    'after',
  )
  expect(second.ok).toBe(true)
  expect(Object.values(store.getDocument().elements)).toMatchObject([
    { id: first.affectedIds[0], text: '已接续' },
  ])
})

it('切换后拒绝旧轮首个工具与只读试算，新画布没有事务', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onEvent?.({ kind: 'turn-started', turnId: 'old', input: '创建元素' })
    plugin.onEvent?.({ kind: 'episode-started', turnId: 'old', episode: 'late' })
  }
  store.reset()
  expect(await panelDeps.executeTool(call, 'late')).toMatchObject({ ok: false })
  expect(await panelDeps.dryRunTool?.(call, 'late')).toMatchObject({ kind: 'error' })
  expect(
    await panelDeps.executeTool(
      { toolName: 'search_elements', callId: 'read', input: { query: 'x' } },
      'late',
    ),
  ).toMatchObject({ ok: false })
  expect(store.getSnapshot().transactions).toHaveLength(0)
  expect(store.getDocument().elements).toEqual({})
})

it('路径和连线临时引用换名只复用一次，保留真实 ID', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const original = {
    ...call,
    input: {
      elements: ['a', 'b'].map((name, i) => ({
        tempId: 'tmp-' + name,
        kind: 'text',
        text: name,
        position: { x: i * 200, y: 0 },
        size: { width: 150, height: 50 },
      })) as unknown[],
      highlightPath: ['tmp-a', 'tmp-b'],
    },
  }
  original.input.elements.push({
    kind: 'connector',
    tempId: 'tmp-edge',
    fromTempId: 'tmp-a',
    toTempId: 'tmp-b',
  })
  const result = await panelDeps.executeTool(original, 'first')
  if (!result.ok) throw new Error(result.message)
  const replay = retryOutputs([
    { id: 'entry', at: 1, kind: 'tool-result', turnId: 'old', call: original, result },
  ])
  const next = JSON.parse(JSON.stringify(original).replaceAll('tmp-', 'tmp-new-')) as ToolCall
  expect(replay(next)?.result.output).toEqual({ replayedIds: result.affectedIds })
  expect(replay(next)).toBeUndefined()
})

it('轮次已被中止时，未落库的工具不能继续提交事务', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const controller = new AbortController()
  controller.abort()
  const result = await panelDeps.executeTool(call, 'stopped', controller.signal)
  expect(result).toMatchObject({ ok: false, code: 'execution_failed' })
  expect(store.getSnapshot().transactions).toHaveLength(0)
  expect(store.getDocument().elements).toEqual({})
})

it('同画布上的用户拖拽、文本编辑、撤回和协作事务不会误触发画布已切换拦截', async () => {
  const store = createCanvasStore()
  const existing = buildShapeElement({ x: 20, y: 20 }, 'rectangle', '既有节点')
  store.applyTransaction(buildUserCreateTransaction([existing]))
  const { panelDeps, dispose } = createAppAssembly(store)

  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onEvent?.({ kind: 'turn-started', turnId: 'same-canvas', input: '继续完善流程图' })
    plugin.onEvent?.({ kind: 'episode-started', turnId: 'same-canvas', episode: 'ep-same' })
  }

  // 在同画布上发生用户拖拽编辑与远端协作者事务
  store.applyTransaction(
    buildUserUpdateTransaction([{ elementId: existing.id, patch: { position: { x: 80, y: 60 } } }]),
  )
  store.applyTransaction({
    id: 'remote-tx-1',
    origin: 'user',
    actorId: 'peer-alice',
    episode: 'ep-remote-alice',
    hlc: { physical: Date.now(), counter: 1 },
    operations: [
      {
        kind: 'update',
        elementId: existing.id,
        patch: { text: '协作者修改后的节点' },
      },
    ],
  })

  // 同画布上的只读与写入工具都必须正常执行
  const readRes = await panelDeps.executeTool(
    { callId: 'read-same', toolName: 'search_elements', input: { query: '协作者' } },
    'ep-same',
  )
  expect(readRes.ok).toBe(true)

  const writeRes = await panelDeps.executeTool(call, 'ep-same')
  expect(writeRes.ok).toBe(true)
  expect(Object.keys(store.getDocument().elements)).toHaveLength(2)

  // 真正的 store.reset（切换画布）才会拒绝旧 episode
  store.reset()
  const afterReset = await panelDeps.executeTool({ ...call, callId: 'after-reset' }, 'ep-same')
  expect(afterReset.ok).toBe(false)
  if (!afterReset.ok) {
    expect(afterReset.message).toContain('画布已切换')
  }
  dispose()
})

it('onTurnEnd 清理轮次状态，dispose 解除 store 订阅并拒绝后续工具调用', async () => {
  const store = createCanvasStore()
  const { panelDeps, dispose } = createAppAssembly(store)
  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onEvent?.({ kind: 'turn-started', turnId: 'turn-cleanup', input: '新建节点' })
    plugin.onEvent?.({ kind: 'episode-started', turnId: 'turn-cleanup', episode: 'ep-cleanup' })
  }

  // 模拟组件卸载时 consume 提前中断，仅触发 onTurnEnd
  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onTurnEnd?.('turn-cleanup', 'aborted')
  }

  // 清理后即使 store.reset，旧 episode 不再保留在映射表中，新的显式 dispose 才会阻止后续写入
  dispose()
  const afterDispose = await panelDeps.executeTool(call, 'ep-after-dispose')
  expect(afterDispose.ok).toBe(false)
  if (!afterDispose.ok) {
    expect(afterDispose.message).toContain('画布已切换')
  }
  expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
})

it('identifyProtectedMentionIds 保护显式禁止改动的提及元素，同时允许全图调整其余元素', async () => {
  const store = createCanvasStore()
  const titleNode = buildShapeElement({ x: 40, y: 40 }, 'rectangle', '主标题')
  const bodyNode = buildShapeElement({ x: 40, y: 180 }, 'rectangle', '正文卡片')
  store.applyTransaction(buildUserCreateTransaction([titleNode, bodyNode]))

  const { panelDeps, dispose } = createAppAssembly(store, {
    getMentionedIds: () => [titleNode.id],
  })

  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onEvent?.({
      kind: 'turn-started',
      turnId: 'turn-protect',
      input: '把全图整理一下，不要动 @主标题',
      mentionedIds: [titleNode.id],
    })
    plugin.onEvent?.({ kind: 'episode-started', turnId: 'turn-protect', episode: 'ep-protect' })
  }

  // 修改非受保护的正文卡片允许通过
  const okRes = await panelDeps.executeTool(
    {
      callId: 'edit-body',
      toolName: 'update_elements',
      input: { updates: [{ elementId: bodyNode.id, text: '整理后的正文' }] },
    },
    'ep-protect',
  )
  expect(okRes.ok).toBe(true)

  // 修改受保护的主标题被拒绝
  const blockedRes = await panelDeps.executeTool(
    {
      callId: 'edit-title',
      toolName: 'update_elements',
      input: { updates: [{ elementId: titleNode.id, text: '篡改主标题' }] },
    },
    'ep-protect',
  )
  expect(blockedRes.ok).toBe(false)
  if (!blockedRes.ok) {
    expect(blockedRes.message).toContain('受保护')
  }
  expect((store.getDocument().elements[titleNode.id] as { text?: string }).text).toBe('主标题')
  dispose()
})

it('重试轮通过 initialDraftIds 恢复前次已建草稿，在受限 MentionScope 下仍可更新前次草稿', async () => {
  const store = createCanvasStore()
  const target = buildShapeElement({ x: 20, y: 20 }, 'rectangle', '目标卡片')
  const priorDraft = buildShapeElement({ x: 260, y: 20 }, 'rectangle', '前次草稿')
  const unrelated = buildShapeElement({ x: 520, y: 20 }, 'rectangle', '无关卡片')
  store.applyTransaction(buildUserCreateTransaction([target, priorDraft, unrelated]))

  const { panelDeps, dispose } = createAppAssembly(store, {
    getMentionedIds: () => [target.id],
  })
  const bridge = getAssemblyBridge(panelDeps)
  expect(bridge).toBeDefined()
  bridge?.setRetryDraftIdsProvider(() => [priorDraft.id])

  for (const plugin of panelDeps.plugins ?? []) {
    plugin.onEvent?.({
      kind: 'turn-started',
      turnId: 'turn-retry-draft',
      input: '只针对这个节点补充细节',
      mentionedIds: [target.id],
      retry: true,
    })
    plugin.onEvent?.({
      kind: 'episode-started',
      turnId: 'turn-retry-draft',
      episode: 'ep-retry-draft',
    })
  }

  // 更新前次重试遗留的草稿节点必须放行
  const draftRes = await panelDeps.executeTool(
    {
      callId: 'edit-prior-draft',
      toolName: 'update_elements',
      input: { updates: [{ elementId: priorDraft.id, text: '重试补充后的草稿' }] },
    },
    'ep-retry-draft',
  )
  expect(draftRes.ok).toBe(true)

  // 修改无关节点仍被受限 MentionScope 拦截
  const unrelatedRes = await panelDeps.executeTool(
    {
      callId: 'edit-unrelated',
      toolName: 'update_elements',
      input: { updates: [{ elementId: unrelated.id, text: '越界改动' }] },
    },
    'ep-retry-draft',
  )
  expect(unrelatedRes.ok).toBe(false)
  dispose()
})

it('deferStoreSubscription 不在构造阶段订阅 store，attach/dispose 成对增减监听且 StrictMode 重挂不泄漏', async () => {
  const store = createCanvasStore()
  let activeListeners = 0
  const rawSubscribe = store.subscribe.bind(store)
  store.subscribe = (listener) => {
    activeListeners += 1
    const unsub = rawSubscribe(listener)
    let released = false
    return () => {
      if (released) return
      released = true
      activeListeners -= 1
      unsub()
    }
  }

  // 构造阶段零监听（模拟 StrictMode 丢弃的首次构造）
  const discarded = createAppAssembly(store, { deferStoreSubscription: true })
  expect(activeListeners).toBe(0)
  expect(discarded.panelDeps).toBeDefined()

  const live = createAppAssembly(store, { deferStoreSubscription: true })
  expect(activeListeners).toBe(0)

  // attach 幂等：重复调用仅挂载 1 个监听
  live.attach()
  live.attach()
  expect(activeListeners).toBe(1)

  // StrictMode 模拟卸载 + 重挂：dispose 清零，再次 attach 恢复且仅 1 个监听
  live.dispose()
  expect(activeListeners).toBe(0)
  live.attach()
  expect(activeListeners).toBe(1)

  // 重挂后 reset 代际守卫依然生效
  for (const plugin of live.panelDeps.plugins ?? []) {
    plugin.onEvent?.({ kind: 'turn-started', turnId: 'strict-turn', input: '新建节点' })
    plugin.onEvent?.({ kind: 'episode-started', turnId: 'strict-turn', episode: 'ep-strict' })
  }
  store.reset()
  const blocked = await live.panelDeps.executeTool(call, 'ep-strict')
  expect(blocked.ok).toBe(false)

  live.dispose()
  expect(activeListeners).toBe(0)
})
