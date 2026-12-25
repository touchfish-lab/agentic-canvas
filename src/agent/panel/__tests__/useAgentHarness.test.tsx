/**
 * useAgentHarness 的 hook 级回归测试(B 侧 review 阻塞项,2026-11-10 13:04Z)。
 *
 * 锁类本身(canvasLock.test.ts)与会话恢复(session.test.ts)已有用例,
 * 这里补的是「hook 接线」这一层:
 * 1. StrictMode 双初始化不会把自己锁死,且中断 turn 恢复仍会执行;
 * 2. turn 执行中失去租约时,工具不执行并以 execution_failed 回传。
 */

import { StrictMode, type ReactNode } from 'react'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentSession } from '../../session/session'
import { agentSessionStorageKey } from '../../session/storage'
import {
  CANVAS_AGENT_LOCK_PREFIX,
  CANVAS_AGENT_LOCK_TTL_MS,
  getTabOwner,
} from '../../session/canvasLock'
import { useAgentHarness } from '../useAgentHarness'
import { createAppAssembly } from '../../../app/assembly'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createOpenAICompatibleProvider } from '../../runtime'
import type { AgentEvent, AgentRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import type { AgentPanelDeps } from '../types'

const CANVAS_ID = 'canvas-under-test'

function lockKey(canvasId: string = CANVAS_ID): string {
  return `${CANVAS_AGENT_LOCK_PREFIX}${canvasId}`
}

function createRuntime(events: readonly AgentEvent[]): AgentRuntime {
  return {
    async *converse() {
      for (const event of events) yield event
    },
    resume: () => {},
    tools: () => [],
  }
}

function createDeps(
  runtime: AgentRuntime,
  executeTool: (call: ToolCall, episode: string) => Promise<ToolExecutionResult>,
): AgentPanelDeps {
  return { runtime, executeTool, onHighlight: () => {} }
}

function neverCalledTool() {
  return vi.fn(async (call: ToolCall, episode: string): Promise<ToolExecutionResult> => {
    throw new Error(`本用例不应执行工具: ${call.toolName}/${episode}`)
  })
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe.each(['converse', 'step'])('%s 选区审批结束', (kind) => {
  const timeoutModes = ['timeout', 'late', 'turnDeadline', 'lateTurn']
  it.each([...timeoutModes, 'changed', 'cancel', 'approved', 'unverified', 'guard'])(
    '%s 在决定后立即返回且不继续后续写入',
    async (mode) => {
      let fingerprint = 'before'
      const call = { toolName: 'delete_elements', callId: 'c', input: { elementIds: ['node'] } }
      const later = {
        toolName: 'delete_elements',
        callId: 'later',
        input: { elementIds: ['other'] },
      }
      const fetchImpl = vi.fn(async () => {
        const tool_calls = [call, later].map((c, index) => ({
          index,
          id: c.callId,
          type: 'function',
          function: { name: c.toolName, arguments: JSON.stringify(c.input) },
        }))
        const data = { choices: [{ delta: { tool_calls }, finish_reason: 'tool_calls' }] }
        return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        })
      })
      const runtime =
        kind === 'converse'
          ? createRuntime([
              { kind: 'episode-started', episode: 'ep' },
              { kind: 'tool-call', episode: 'ep', call },
              { kind: 'tool-call', episode: 'ep', call: later },
              { kind: 'text-delta', text: '不应出现的后续回复' },
              { kind: 'turn-done' },
            ])
          : createAppAssembly(createCanvasStore(), {
              runtimeProvider: createOpenAICompatibleProvider({ fetchImpl }),
            }).panelDeps.runtime
      const resume = vi.spyOn(runtime, 'resume')
      const executeTool = neverCalledTool()
      if (mode === 'approved' || mode === 'unverified') {
        executeTool.mockImplementationOnce(async (c, episode) => ({
          ok: true,
          toolName: c.toolName,
          callId: c.callId,
          affectedIds: ['node', 'edge'],
          ...(mode === 'approved'
            ? {
                transaction: {
                  id: 'tx-delete',
                  actorId: 'agent',
                  origin: 'agent' as const,
                  episode,
                  hlc: { physical: 1, counter: 0 },
                  operations: [
                    { kind: 'delete' as const, elementId: 'node' },
                    { kind: 'delete' as const, elementId: 'edge' },
                  ],
                },
              }
            : {}),
        }))
      }
      const guarded = mode === 'guard'
      const order: string[] = []
      const stops: string[] = []
      let reply = ''
      const deps: AgentPanelDeps = {
        ...createDeps(runtime, executeTool),
        ...(guarded ? { maxConsecutiveToolErrors: 1 } : {}),
        ...(mode === 'turnDeadline' || mode === 'lateTurn' ? { maxTurnDurationMs: 20 } : {}),
        plugins: [
          {
            name: 'observe-approval',
            onEvent(event) {
              if (event.kind === 'guard-triggered') order.push(event.reason)
              if (event.kind === 'text-done' || event.kind === 'turn-finished')
                order.push(event.kind)
              if (event.kind === 'turn-finished') stops.push(event.stopReason ?? '')
              if (event.kind === 'text-delta') reply += event.text
            },
          },
        ],
        selectionLabels: () => new Map([['node', '选中原件']]),
        deletionFingerprint: () => fingerprint,
        dryRunTool: async () => ({
          kind: 'plan',
          plan: {
            callId: 'c',
            toolName: 'delete_elements',
            creates: [],
            updates: [],
            deletes: [
              { id: 'node', type: 'shape' },
              { id: 'edge', type: 'connector' },
            ],
          },
        }),
      }
      const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID))
      vi.useFakeTimers()
      try {
        let promise!: Promise<void>
        await act(async () => {
          promise = result.current.send('删除选中框')
        })
        expect(result.current.pendingApproval?.selectionWarning).toContain('选中原件')
        if (mode === 'turnDeadline' || mode === 'lateTurn') {
          await act(async () => {
            if (mode === 'turnDeadline') await vi.advanceTimersByTimeAsync(20)
            else {
              vi.setSystemTime(Date.now() + 20)
              result.current.approvePendingTool()
            }
          })
          expect(result.current.pendingApproval).toBeNull()
          expect(result.current.busy).toBe(false)
          act(() => result.current.approvePendingTool())
          await promise
          expect(executeTool).not.toHaveBeenCalled()
          expect(stops).toEqual(['max_duration'])
          expect(result.current.entries.at(-1)).toMatchObject({
            kind: 'error',
            message: expect.stringContaining('生成超时，已停止，本轮已应用 0 个事务'),
          })
          return
        }
        await act(async () => {
          if (mode === 'timeout') {
            await vi.advanceTimersByTimeAsync(29999)
            expect(resume).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)
          } else if (mode === 'late') {
            vi.setSystemTime(Date.now() + 30_001)
            result.current.approvePendingTool()
          } else if (mode === 'cancel' || guarded) result.current.rejectPendingTool()
          else {
            if (mode === 'changed') fingerprint = 'after'
            result.current.approvePendingTool()
          }
          await promise
        })
        expect(result.current.busy).toBe(false)
        const approved = mode === 'approved'
        expect(result.current.pendingApproval).toBeNull()
        expect(stops).toEqual([guarded ? 'loop_detected' : approved ? 'completed' : 'error'])
        expect(order).toEqual(
          guarded
            ? ['text-done', 'loop_detected', 'turn-finished']
            : ['text-done', 'turn-finished'],
        )
        expect(resume.mock.calls.map(([id]) => id)).toEqual(
          kind === 'step' ? ['c', 'later'] : ['c'],
        )
        if (kind === 'step')
          expect(resume.mock.calls[1]?.[1]).toMatchObject({ ok: false, callId: 'later' })
        if (guarded) expect(reply).toContain('请保留原件')
        expect(result.current.lastStopReason).toBe(stops[0])
        expect(executeTool).toHaveBeenCalledTimes(approved || mode === 'unverified' ? 1 : 0)
        expect(resume).toHaveBeenCalledWith(
          'c',
          expect.objectContaining({ ok: approved || mode === 'unverified' }),
        )
        expect(fetchImpl).toHaveBeenCalledTimes(kind === 'step' ? 1 : 0)
        expect(reply).not.toContain('不应出现')
        expect(reply).toContain('本轮已停止')
        if (approved) expect(reply).toContain('tx-delete')
        else expect(reply).not.toContain('已按确认删除')
        if (mode === 'timeout' || mode === 'late') expect(reply).toContain('等待确认超时')
        const terminal = new AgentSession(CANVAS_ID).events().filter((e) => e.kind === 'turn')
        expect(terminal).toEqual([
          expect.objectContaining({
            status: approved ? 'finished' : 'failed',
            stopReason: stops[0],
          }),
        ])
        if (!approved) expect(result.current.lastCompletedTurn).toBeNull()
        if (mode === 'cancel') expect(reply).toContain('保留原件')
        if (mode === 'changed') expect(reply).toContain('状态已改变')
      } finally {
        vi.useRealTimers()
      }
    },
  )
})

it.each(['原件', '关联连线'])(
  '切换画布中断审批，重开后选区为空也须再次确认删除%s',
  async (target) => {
    const store = createCanvasStore()
    const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '需求')
    const b = buildShapeElement({ x: 250, y: 0 }, 'rectangle', '设计')
    const edge = buildConnectorElement(a, b, 'right', 'left')
    store.applyTransaction(buildUserCreateTransaction([a, b, edge]))
    store.setSelection([a.id])
    const id = target === '原件' ? a.id : edge.id
    const call = { toolName: 'delete_elements', callId: 'repeat', input: { elementIds: [id] } }
    const mount = (episode: string) => {
      const deps = {
        ...createAppAssembly(store).panelDeps,
        runtime: createRuntime([
          { kind: 'episode-started', episode },
          { kind: 'tool-call', episode, call },
          { kind: 'turn-done' },
        ]),
      }
      return renderHook(() => useAgentHarness(deps, CANVAS_ID))
    }
    const first = mount('before')
    let running!: Promise<void>
    await act(async () => {
      running = first.result.current.send('删除指定对象')
    })
    expect(first.result.current.pendingApproval?.selectionWarning).toContain('需求')
    first.unmount()
    await running
    store.setSelection([])
    const second = mount('after')
    await act(async () => {
      running = second.result.current.retry()
    })
    expect(second.result.current.pendingApproval?.selectionWarning).toContain('需求')
    expect(store.getSnapshot().transactions).toHaveLength(1)
    await act(async () => {
      second.result.current.approvePendingTool()
      await running
    })
    expect(store.getSnapshot().transactions).toHaveLength(2)
    expect(store.getDocument().elements[id]).toBeUndefined()
    expect(second.result.current.records.map((r) => r.status)).toEqual(['failure', 'success'])
    second.unmount()
    const restored = mount('restored')
    expect(restored.result.current.records.map((r) => r.status)).toEqual(['failure', 'success'])
  },
)

it('没有上下文快照也保存原选区，重开后上下文构建失败再重试仍保护关联线', async () => {
  const store = createCanvasStore()
  const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '需求')
  const b = buildShapeElement({ x: 250, y: 0 }, 'rectangle', '设计')
  const edge = buildConnectorElement(a, b, 'right', 'left')
  store.applyTransaction(buildUserCreateTransaction([a, b, edge]))
  store.setSelection([a.id])
  const { panelDeps } = createAppAssembly(store)
  const call = { toolName: 'delete_elements', callId: 'del', input: { elementIds: [edge.id] } }
  const deps = {
    ...panelDeps,
    context: vi.fn().mockReturnValue(undefined),
    runtime: createRuntime([
      { kind: 'episode-started', episode: 'delete' },
      { kind: 'tool-call', episode: 'delete', call },
      { kind: 'turn-done' },
    ]),
  }
  const mount = () => renderHook(() => useAgentHarness(deps, CANVAS_ID))
  const first = mount()
  let running!: Promise<void>
  await act(async () => {
    running = first.result.current.send('删除指定的线')
  })
  expect(first.result.current.pendingApproval?.selectionWarning).toContain('需求')
  first.unmount()
  await running
  store.setSelection([])
  deps.context.mockImplementationOnce(() => {
    throw new Error('构建失败')
  })
  const second = mount()
  await act(() => second.result.current.retry())
  expect(second.result.current.entries.at(-1)).toMatchObject({
    message: '构建失败',
    retryable: true,
  })
  second.unmount()
  const third = mount()
  await act(async () => {
    running = third.result.current.retry()
  })
  expect(third.result.current.pendingApproval?.selectionWarning).toContain('需求')
  await act(async () => {
    third.result.current.rejectPendingTool()
    await running
  })
  expect(store.getSnapshot().transactions).toHaveLength(1)
  const history = new AgentSession(CANVAS_ID).events()
  expect(history.filter((event) => event.kind === 'user')).toHaveLength(1)
  expect(history.filter((event) => event.kind === 'context')).toHaveLength(0)
  expect(
    history.filter((event) => event.kind === 'selection').map((event) => event.selectedIds),
  ).toEqual([[a.id], [a.id]])
})

it.each(['有选区', '空选区', '记录缺失'])('重试旧会话的单项删除，兼容%s', async (mode) => {
  const store = createCanvasStore()
  const node = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '需求')
  store.applyTransaction(buildUserCreateTransaction([node]))
  store.setSelection([])
  const session = new AgentSession(CANVAS_ID)
  session.append({ kind: 'user', turnId: 'old', text: '删除指定对象' })
  if (mode !== '记录缺失') {
    const snapshot = createAppAssembly(store).panelDeps.context!()!
    session.append({
      kind: 'context',
      turnId: 'old',
      ...snapshot,
      selectedIds: mode === '有选区' ? [node.id] : [],
    })
    session.append({
      kind: 'context',
      turnId: 'old',
      ...snapshot,
      selectedIds: mode === '有选区' ? [] : [node.id],
    })
  }
  session.append({ kind: 'turn', turnId: 'old', status: 'interrupted' })
  session.flush()
  const call = { toolName: 'delete_elements', callId: 'del', input: { elementIds: [node.id] } }
  const deps = {
    ...createAppAssembly(store).panelDeps,
    runtime: createRuntime([
      { kind: 'episode-started', episode: 'legacy' },
      { kind: 'tool-call', call, episode: 'legacy' },
      { kind: 'turn-done' },
    ]),
  }
  const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  let running!: Promise<void>
  await act(async () => {
    running = result.current.retry()
  })
  if (mode === '空选区') {
    expect(result.current.pendingApproval).toBeNull()
    await running
    expect(store.getDocument().elements[node.id]).toBeUndefined()
    return
  }
  expect(result.current.pendingApproval?.selectionWarning).toContain(
    mode === '记录缺失' ? '缺少原选区' : '需求',
  )
  await act(async () => {
    result.current.rejectPendingTool()
    await running
  })
  expect(store.getSnapshot().transactions).toHaveLength(1)
})

it('首发上下文失败保留草稿，刷新后报错不能误重试上一条指令', async () => {
  const session = new AgentSession(CANVAS_ID)
  session.append({ kind: 'user', turnId: 'prior', text: '上一条指令' })
  session.append({ kind: 'turn', turnId: 'prior', status: 'finished' })
  session.flush()
  const started = vi.fn()
  const deps = {
    ...createAppAssembly(createCanvasStore()).panelDeps,
    context: () => {
      throw new Error('首发失败')
    },
  }
  const first = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  await act(() => first.result.current.send('新的指令', [], started))
  expect(started).not.toHaveBeenCalled()
  first.unmount()
  const restored = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  expect(restored.result.current.entries.at(-1)).toMatchObject({
    message: '首发失败',
    retryable: false,
  })
})

describe('useAgentHarness 租约接线', () => {
  it('请求失败后重试和重开画布都使用原始引用，保留最新卡片内容', async () => {
    const store = createCanvasStore()
    const ids = ['redis']
    const { panelDeps } = createAppAssembly(store, {
      getMentionedIds: () => ids,
      // 端口 0 不接受连接，触发真实网络错误，不向外部服务发送测试文档。
      runtimeProvider: createOpenAICompatibleProvider({ baseURL: 'http://127.0.0.1:0/v1' }),
    })
    store.applyTransaction({
      id: 'seed',
      episode: 'seed',
      actorId: 'user',
      origin: 'user',
      hlc: { physical: 1, counter: 0 },
      operations: ['redis', 'mysql'].map((id, index) => ({
        kind: 'create',
        element: {
          id,
          type: 'text',
          text: id,
          position: { x: 200 * index, y: 0 },
          size: { width: 120, height: 60 },
          style: {},
        },
      })),
    })
    const mount = () => renderHook(() => useAgentHarness(panelDeps, CANVAS_ID))
    const first = mount()
    await act(() => first.result.current.send('只针对这个节点补充说明，其他不变'))
    expect(first.result.current.entries.some((entry) => entry.kind === 'error')).toBe(true)
    ids.splice(0, 1, 'mysql')
    const update = await panelDeps.executeTool(
      {
        toolName: 'update_elements',
        callId: 'rename',
        input: { updates: [{ elementId: 'redis', text: '更新后的库存' }] },
      },
      'rename',
    )
    expect(update.ok).toBe(true)
    await act(() => first.result.current.retry())
    first.unmount()
    const restored = mount()
    expect(restored.result.current.canRetry).toBe(true)
    await act(() => restored.result.current.retry())
    const events = new AgentSession(CANVAS_ID).events()
    expect(events.filter((event) => event.kind === 'user')).toMatchObject([
      { mentionedIds: ['redis'] },
    ])
    const contexts = events.filter((event) => event.kind === 'context')
    expect(contexts).toHaveLength(3)
    expect(contexts[0]!.text).not.toContain('更新后的库存')
    for (const context of contexts.slice(1)) {
      expect(context.text).toBe(panelDeps.context!(['redis'])!.text)
      expect(context.text).toContain('更新后的库存')
    }
  })

  it('旧会话缺少原始局部引用时，请求重新点名且不写画布', async () => {
    const session = new AgentSession(CANVAS_ID)
    session.append({ kind: 'user', turnId: 'old', text: '只针对这两个节点补充说明' })
    session.flush()
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store, { getMentionedIds: () => ['other'] })
    const { result } = renderHook(() => useAgentHarness(panelDeps, CANVAS_ID))
    await act(() => result.current.retry())
    expect(result.current.entries.at(-1)).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('重新 @'),
    })
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('执行中切换模型配置仍遵守原轮提及范围，下一轮按新配置执行', async () => {
    const store = createCanvasStore()
    const runtimeProvider = createOpenAICompatibleProvider({ baseURL: 'http://127.0.0.1:0/v1' })
    const { panelDeps } = createAppAssembly(store, {
      runtimeProvider,
      getMentionedIds: () => ['redis'],
    })
    store.applyTransaction({
      id: 'seed',
      episode: 'seed',
      actorId: 'user',
      origin: 'user',
      hlc: { physical: 1, counter: 0 },
      operations: ['redis', 'mysql'].map((id, index) => ({
        kind: 'create',
        element: {
          id,
          type: 'text',
          text: id,
          position: { x: 200 * index, y: 0 },
          size: { width: 120, height: 60 },
          style: {},
        },
      })),
    })
    const next = createAppAssembly(store, {
      runtimeProvider,
      getMentionedIds: () => ['mysql'],
    }).panelDeps
    const checks: Promise<ToolExecutionResult>[] = []
    function watch(deps: AgentPanelDeps): AgentPanelDeps {
      return {
        ...deps,
        plugins: [
          ...deps.plugins!,
          {
            name: 'verify-episode-scope',
            onEvent(event) {
              if (event.kind !== 'episode-started') return
              checks.push(
                deps.executeTool(
                  {
                    callId: 'cross',
                    toolName: 'update_elements',
                    input: { updates: [{ elementId: 'mysql', text: '库存说明' }] },
                  },
                  event.episode,
                ),
              )
            },
          },
        ],
      }
    }
    const { result, rerender } = renderHook(
      (deps: AgentPanelDeps) => useAgentHarness(deps, CANVAS_ID),
      { initialProps: watch(panelDeps) },
    )
    let pending!: Promise<void>
    act(() => {
      pending = result.current.send('只改 Redis')
    })
    expect(result.current.busy).toBe(true)
    rerender(watch(next))
    await act(() => pending)
    expect(await checks[0]).toMatchObject({
      ok: false,
      message: expect.stringContaining('mysql'),
    })
    expect(store.getSnapshot().transactions).toHaveLength(1)
    await act(() => result.current.send('只改 MySQL'))
    expect(await checks[1]).toMatchObject({ ok: true, affectedIds: ['mysql'] })
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it('StrictMode 双初始化后仍持有租约,并执行中断 turn 恢复', async () => {
    const recover = vi.spyOn(AgentSession.prototype, 'recoverInterruptedTurns')
    const deps = createDeps(createRuntime([{ kind: 'turn-done' }]), neverCalledTool())

    const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID), {
      wrapper: ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>,
    })

    // 首屏不是「别人持锁」的只读态;被丢弃的那次初始化没有留下他人 owner 的 lease
    expect(result.current.locked).toBe(false)
    expect(recover).toHaveBeenCalled()

    // StrictMode 的 setup → cleanup → setup 之后,lease 仍归本标签页所有
    await waitFor(() => {
      const raw = window.localStorage.getItem(lockKey())
      expect(raw).not.toBeNull()
      expect(JSON.parse(raw as string)).toMatchObject({ owner: getTabOwner() })
    })
  })

  it('turn 执行中失去租约时工具不执行,结果为 execution_failed', async () => {
    const resumed: { callId: string; result: ToolExecutionResult }[] = []
    const runtime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'episode-1' }
        // 模拟另一个标签页在 turn 执行中接管租约(未过期)
        window.localStorage.setItem(
          lockKey(),
          JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + CANVAS_AGENT_LOCK_TTL_MS }),
        )
        yield {
          kind: 'tool-call',
          call: { callId: 'call-1', toolName: 'create_elements', input: {} },
          episode: 'episode-1',
        }
      },
      resume: (callId, result) => {
        resumed.push({ callId, result })
      },
      tools: () => [],
    }
    const executeTool = neverCalledTool()
    const { result } = renderHook(() =>
      useAgentHarness(createDeps(runtime, executeTool), CANVAS_ID),
    )

    await act(async () => {
      await result.current.send('画一个三层架构图')
    })

    expect(executeTool).not.toHaveBeenCalled()
    expect(resumed).toHaveLength(1)
    expect(resumed[0]?.result).toMatchObject({ ok: false, code: 'execution_failed' })
  })

  it('local 图片预处理期间显示进度提示并拦截重复点击，完成后恢复正常发送', async () => {
    vi.stubEnv('VITE_AGENT_OCR', 'off')
    const sentInputs: string[] = []
    const runtime: AgentRuntime = {
      async *converse(request) {
        sentInputs.push(request.message)
        yield { kind: 'episode-started', episode: 'episode-local-img' }
        yield { kind: 'turn-done' }
      },
      resume: () => {},
      tools: () => [],
    }
    const { result } = renderHook(() =>
      useAgentHarness(createDeps(runtime, neverCalledTool()), CANVAS_ID, 'local'),
    )

    const sampleImage = {
      mediaType: 'image/png' as const,
      data: 'AAAA',
      name: 'clip.png',
    }

    const firstStarted = vi.fn()
    const duplicateStarted = vi.fn()
    let firstPromise: Promise<void> | undefined
    act(() => {
      firstPromise = result.current.send('请根据图片整理要点', [sampleImage], firstStarted)
    })

    await waitFor(() => {
      expect(result.current.notice).toBe('正在本地解析图片与提取文字…')
    })

    expect(result.current.preparing).toBe(true)
    expect(firstStarted).not.toHaveBeenCalled()
    await act(async () => {
      await result.current.send('重复发送', [], duplicateStarted)
    })
    expect(result.current.notice).toBe('上一轮附件仍在处理，请稍候')

    await act(async () => {
      await firstPromise
    })

    await waitFor(() => {
      expect(sentInputs).toHaveLength(1)
    })
    expect(firstStarted).toHaveBeenCalledTimes(1)
    expect(duplicateStarted).not.toHaveBeenCalled()
    expect(result.current.preparing).toBe(false)
    expect(sentInputs[0]).toContain('[local_image_context]')
    expect(result.current.notice).toBeNull()
  })

  it('本地读图期间失去租约，发送回调和用户消息都等待下一次有效提交', async () => {
    vi.stubEnv('VITE_AGENT_OCR', 'off')
    const deps = createDeps(createRuntime([{ kind: 'turn-done' }]), neverCalledTool())
    const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID, 'local'))
    const onStarted = vi.fn()
    const images = [{ mediaType: 'image/png' as const, data: 'AAAA', name: 'clip.png' }]
    await act(async () => {
      const pending = result.current.send('读这张图', images, onStarted)
      window.localStorage.setItem(
        lockKey(),
        JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + CANVAS_AGENT_LOCK_TTL_MS }),
      )
      await pending
    })
    expect(result.current.locked).toBe(true)
    expect(result.current.notice).toContain('本轮输入未发送')
    expect(result.current.preparing).toBe(false)
    expect(result.current.entries).toHaveLength(0)
    expect(onStarted).not.toHaveBeenCalled()
    window.localStorage.removeItem(lockKey())
    await act(async () => {
      await result.current.send('读这张图', images, onStarted)
    })
    expect(onStarted).toHaveBeenCalledTimes(1)
    expect(result.current.entries.filter((entry) => entry.kind === 'user')).toHaveLength(1)
  })

  it('确认回调与本地用户记录同步，重复点击和重试都不能重复消费草稿', async () => {
    const deps = createDeps(createRuntime([{ kind: 'turn-done' }]), neverCalledTool())
    const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    const recorded: string[] = []
    const onStarted = () =>
      recorded.push(window.localStorage.getItem(agentSessionStorageKey(CANVAS_ID)) ?? '')
    await act(async () => {
      const pending = result.current.send('首次已确认', [], onStarted)
      expect(recorded).toHaveLength(1)
      expect(recorded[0]).toContain('首次已确认')
      await result.current.send('重复输入', [], onStarted)
      await pending
      await result.current.retry()
    })
    expect(recorded).toHaveLength(1)
    expect(result.current.entries.filter((entry) => entry.kind === 'user')).toHaveLength(1)
  })

  it('多行输入发送与重试保留首行缩进和末尾换行，恢复的历史不重复用户正文', async () => {
    const raw = '    const stage = {\n\tready: true,\n\n    }  \n'
    const runtime = createRuntime([{ kind: 'turn-done' }])
    const converse = vi.spyOn(runtime, 'converse')
    const deps = createDeps(runtime, neverCalledTool())
    const first = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    await act(async () => {
      await first.result.current.send(' \n\t\n')
      await first.result.current.send(raw)
      await first.result.current.retry()
    })
    expect(converse.mock.calls.map(([input]) => input.message)).toEqual([raw, raw])
    expect(first.result.current.entries.filter((e) => e.kind === 'user')).toEqual([
      expect.objectContaining({ text: raw }),
    ])
    first.unmount()
    const next = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    expect(next.result.current.entries.filter((e) => e.kind === 'user')).toEqual([
      expect.objectContaining({ text: raw }),
    ])
    await act(async () => {
      await next.result.current.retry()
    })
    expect(converse.mock.calls.map(([input]) => input.message)).toEqual([raw, raw, raw])
  })

  it('读图期间离开画布不重新抢锁或在卸载后发送', async () => {
    vi.stubEnv('VITE_AGENT_OCR', 'off')
    const runtime = createRuntime([{ kind: 'turn-done' }])
    const converse = vi.spyOn(runtime, 'converse')
    const deps = createDeps(runtime, neverCalledTool())
    const { result, unmount } = renderHook(() => useAgentHarness(deps, CANVAS_ID, 'local'))
    const started = vi.fn()
    let pending: Promise<void> | undefined
    act(() => {
      pending = result.current.send(
        '尚未处理完成',
        [{ mediaType: 'image/png', data: 'AAAA', name: 'clip.png' }],
        started,
      )
    })
    expect(result.current.preparing).toBe(true)
    unmount()
    await pending
    expect(converse).not.toHaveBeenCalled()
    expect(started).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(lockKey())).toBeNull()
  })

  it('自动应用模式下对 summarize_canvas_history 与 inspect_canvas 跳过 dryRun 确认直接执行', async () => {
    const resumed: { callId: string; result: ToolExecutionResult }[] = []
    const runtime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'episode-ro' }
        yield {
          kind: 'tool-call',
          call: {
            callId: 'ro-1',
            toolName: 'summarize_canvas_history',
            input: { focus: 'who-changed-what' },
          },
          episode: 'episode-ro',
        }
        yield {
          kind: 'tool-call',
          call: {
            callId: 'ro-2',
            toolName: 'inspect_canvas',
            input: {},
          },
          episode: 'episode-ro',
        }
        yield { kind: 'turn-done' }
      },
      resume: (callId, result) => {
        resumed.push({ callId, result })
      },
      tools: () => [],
    }

    const dryRunTool = vi.fn(async () => {
      throw new Error('只读工具不应触发 dryRunTool')
    })
    const executeTool = vi.fn(async (call: ToolCall): Promise<ToolExecutionResult> => ({
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: [],
      summary: `${call.toolName} 已执行`,
    }))

    const deps: AgentPanelDeps = {
      runtime,
      executeTool,
      dryRunTool,
      onHighlight: () => {},
    }

    const { result } = renderHook(() => useAgentHarness(deps, CANVAS_ID, { imageMode: 'native' }))

    await act(async () => {
      await result.current.send('总结改动并体检画布')
    })

    expect(dryRunTool).not.toHaveBeenCalled()
    expect(result.current.pendingApproval).toBeNull()
    expect(executeTool).toHaveBeenCalledTimes(2)
    expect(resumed).toHaveLength(2)
    expect(resumed[0]?.result).toMatchObject({
      ok: true,
      summary: 'summarize_canvas_history 已执行',
    })
    expect(resumed[1]?.result).toMatchObject({ ok: true, summary: 'inspect_canvas 已执行' })
  })
})

describe('#363 中止后的恢复', () => {
  it('切换时同步保存一笔事务，旧响应不能继续写，重新打开重试只补缺失操作', async () => {
    let release!: () => void
    const block = new Promise<void>((r) => {
      release = r
    })
    let attempts = 0
    const runtime: AgentRuntime = {
      async *converse() {
        const n = ++attempts
        const episode = 'ep' + n
        yield { kind: 'episode-started', episode }
        yield {
          kind: 'tool-call',
          episode,
          call: {
            toolName: 'create_elements',
            callId: 'first' + n,
            input: n === 1 ? { a: 1, b: 2 } : { b: 2, a: 1 },
          },
        }
        if (n === 1) await block
        yield {
          kind: 'tool-call',
          episode,
          call: { toolName: 'create_elements', callId: 'next' + n, input: { a: 3 } },
        }
        yield { kind: 'turn-done' }
      },
      resume: () => {},
      tools: () => [],
    }
    const execute = vi.fn(
      async (call: ToolCall, episode: string): Promise<ToolExecutionResult> => ({
        ok: true,
        toolName: call.toolName,
        callId: call.callId,
        affectedIds: [call.callId],
        transaction: {
          id: 'tx' + call.callId,
          episode,
          origin: 'agent',
          actorId: 'agent',
          hlc: { physical: 1, counter: 0 },
          operations: [{ kind: 'delete', elementId: call.callId }],
        },
      }),
    )
    const deps = createDeps(runtime, execute)
    const first = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    let running!: Promise<void>
    await act(async () => {
      running = first.result.current.send('接着画图')
    })
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    first.unmount()
    const view = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    expect(view.result.current.entries.at(-1)).toMatchObject({
      kind: 'error',
      message: expect.stringContaining('已应用 1 个事务'),
      retryable: true,
    })
    expect(view.result.current.canRetry).toBe(true)
    await act(async () => {
      release()
      await running
      await view.result.current.retry()
    })
    expect(execute.mock.calls.map(([call]) => call.callId)).toEqual(['first1', 'next2'])
    const events = new AgentSession(CANVAS_ID).events()
    expect(events.filter((e) => e.kind === 'turn').map((e) => e.status)).toEqual([
      'interrupted',
      'finished',
    ])
    expect(
      events.filter((e) => e.kind === 'tool-result' && e.result.ok && e.result.transaction),
    ).toHaveLength(2)
    await act(() => view.result.current.send('新要求'))
    expect(execute).toHaveBeenCalledTimes(4)
  })
  it.each(['请求中止', '主动取消', '超时'])('%s 后终态可重开', async (reason) => {
    if (reason === '超时') vi.useFakeTimers()
    let release!: () => void
    const block = new Promise<void>((r) => {
      release = r
    })
    const runtime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode: 'e' }
        if (reason === '请求中止') throw new DOMException('请求中止', 'AbortError')
        await block
        yield { kind: 'turn-done' }
      },
      resume: () => {},
      tools: () => [],
    }
    const eventsAtDeadline: string[] = []
    const deps: AgentPanelDeps = {
      ...createDeps(runtime, neverCalledTool()),
      plugins: [
        {
          name: 'observe-deadline',
          onEvent(event) {
            if (event.kind === 'guard-triggered') eventsAtDeadline.push('guard-' + event.reason)
            if (event.kind === 'turn-finished') eventsAtDeadline.push('finish-' + event.stopReason)
            if (event.kind === 'turn-aborted' || event.kind === 'turn-failed')
              eventsAtDeadline.push(event.kind)
          },
        },
      ],
      maxTurnDurationMs: reason === '超时' ? 10 : 10000,
    }
    const view = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    let pending!: Promise<void>
    await act(async () => {
      pending = view.result.current.send('继续画图')
    })
    if (reason === '主动取消') act(() => view.result.current.stop())
    if (reason === '超时') {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9)
        expect(eventsAtDeadline).toEqual([])
      })
      expect(view.result.current.busy).toBe(true)
      expect(new AgentSession(CANVAS_ID).events().filter((e) => e.kind === 'turn')).toHaveLength(0)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      vi.useRealTimers()
    }
    await act(async () => {
      release()
      await pending
    })
    if (reason === '超时') {
      expect(eventsAtDeadline).toEqual(['guard-max_duration', 'finish-max_duration'])
      expect(view.result.current.lastStopReason).toBe('max_duration')
      const events = new AgentSession(CANVAS_ID).events()
      expect(events.filter((e) => e.kind === 'turn')).toMatchObject([
        { status: 'failed', stopReason: 'max_duration' },
      ])
      expect(events.filter((e) => e.kind === 'error')).toMatchObject([
        {
          message: expect.stringContaining('生成超时，已停止，本轮已应用 0 个事务'),
          retryable: true,
        },
      ])
    }
    view.unmount()
    const restored = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    expect(restored.result.current.entries.at(-1)).toMatchObject({
      kind: 'error',
      retryable: true,
      message: expect.stringContaining(reason === '主动取消' ? '已取消' : reason),
    })
    expect(restored.result.current.canRetry).toBe(true)
  })
})

it('部分重发 A+B 中的 A 并新增 C，真实 store 只增加一笔创建 C 的事务', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let attempt = 0
  const runtime: AgentRuntime = {
    async *converse() {
      const n = ++attempt
      const episode = 'episode' + n
      yield { kind: 'episode-started', episode }
      yield {
        kind: 'tool-call',
        episode,
        call: {
          toolName: 'create_elements',
          callId: 'call' + n,
          input: {
            elements: (n === 1 ? ['A', 'B'] : ['A', 'C']).map((text, i) => ({
              tempId: 'tmp-' + n + '-' + i,
              text,
              kind: 'text',
              size: { width: 100, height: 60 },
              position: { x: text === 'A' ? 0 : 200 * n, y: 100 },
            })),
          },
        },
      }
      if (n === 1) throw new Error('连接中断')
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }
  const deps = { ...panelDeps, runtime }
  const view = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  await act(() => view.result.current.send('补充卡片'))
  expect(store.getSnapshot().transactions).toHaveLength(1)
  expect(view.result.current.entries.at(-1)).toMatchObject({
    kind: 'error',
    appliedTransactions: 1,
  })
  const saved = new AgentSession(CANVAS_ID).events()
  expect(saved.filter((e) => e.kind === 'error')).toEqual([
    expect.objectContaining({ appliedTransactions: 1 }),
  ])
  await act(() => view.result.current.retry())
  expect(store.getSnapshot().transactions).toHaveLength(2)
  expect(store.getSnapshot().transactions[1]?.operations).toHaveLength(1)
  expect(
    Object.values(store.getDocument().elements)
      .map((el) => ('text' in el ? el.text : ''))
      .sort(),
  ).toEqual(['A', 'B', 'C'])
})

it.each(['create_elements', 'update_elements'])(
  '#363 %s 重试整批预检，失败再纠正后只提交缺少的项',
  async (toolName) => {
    const store = createCanvasStore()
    const creating = toolName === 'create_elements'
    const left = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '原件一')
    const right = buildShapeElement({ x: 250, y: 0 }, 'rectangle', '原件二')
    if (!creating) store.applyTransaction(buildUserCreateTransaction([left, right]))
    const { panelDeps } = createAppAssembly(store)
    const batch = (callId: string, duplicate = false): ToolCall => {
      const texts = callId === 'first' ? ['A'] : ['A', callId === 'blank' ? '' : 'B']
      const elements = texts.map((text, i) => ({
        tempId: 'tmp-' + (duplicate ? 0 : i),
        kind: 'text',
        text,
        size: { width: 100, height: 60 },
        position: { x: i * 250, y: 0 },
      }))
      const updates = texts.map((text, i) => ({
        elementId: i === 0 || duplicate ? left.id : right.id,
        text,
      }))
      return { toolName, callId, input: creating ? { elements } : { updates } }
    }
    let attempt = 0
    const runtime: AgentRuntime = {
      async *converse() {
        const episode = 'batch-' + ++attempt
        yield { kind: 'episode-started', episode }
        if (attempt === 1) {
          yield { kind: 'tool-call', episode, call: batch('first') }
          throw new Error('连接中断')
        }
        yield { kind: 'tool-call', episode, call: batch('duplicate', true) }
        yield { kind: 'tool-call', episode, call: batch(creating ? 'blank' : 'failed') }
        yield { kind: 'tool-call', episode, call: batch('fixed') }
        yield { kind: 'turn-done' }
      },
      resume: () => {},
      tools: () => [],
    }
    const deps: AgentPanelDeps = {
      ...panelDeps,
      runtime,
      async executeTool(call, episode, signal) {
        if (call.callId === 'failed') {
          return {
            ok: false,
            toolName,
            callId: call.callId,
            code: 'execution_failed',
            message: '写入失败',
          }
        }
        return panelDeps.executeTool(call, episode, signal)
      },
    }
    const view = renderHook(() => useAgentHarness(deps, CANVAS_ID))
    await act(() => view.result.current.send('补全卡片'))
    await act(() => view.result.current.retry())
    const results = new AgentSession(CANVAS_ID)
      .events()
      .filter((event) => event.kind === 'tool-result')
      .map((event) => event.result)
    expect(results).toMatchObject([
      { ok: true },
      {
        ok: false,
        code: 'invalid_params',
        path: creating ? '/elements/1/tempId' : '/updates/1/elementId',
      },
      creating
        ? { ok: false, code: 'invalid_params', path: '/elements/1/text' }
        : { ok: false, code: 'execution_failed' },
      { ok: true, output: { replayedIds: [expect.any(String)] } },
    ])
    const writes = store.getSnapshot().transactions.filter((tx) => tx.origin === 'agent')
    expect(writes).toHaveLength(2)
    expect(writes[1]?.operations).toHaveLength(1)
    expect(
      Object.values(store.getDocument().elements)
        .map((node) => 'text' in node && node.text)
        .sort(),
    ).toEqual(['A', 'B'])
  },
)

it('#363 重试只回传已有结果再断网时，本轮不累计旧事务', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let attempt = 0
  const runtime: AgentRuntime = {
    async *converse() {
      const episode = 'try-' + ++attempt
      yield { kind: 'episode-started', episode }
      const call = {
        toolName: 'create_elements',
        callId: episode,
        input: {
          elements: [
            {
              tempId: 'tmp-' + attempt,
              kind: 'text',
              text: '只写一次',
              position: { x: 0, y: 0 },
              size: { width: 160, height: 60 },
            },
          ],
        },
      }
      yield { kind: 'tool-call', episode, call }
      yield {
        kind: 'error',
        error: { code: 'network_error', message: '网络中断', retryable: true },
      }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }
  const deps = { ...panelDeps, runtime }
  const view = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  await act(() => view.result.current.send('画出一步'))
  await act(() => view.result.current.retry())
  await act(() => view.result.current.retry())
  expect(store.getSnapshot().transactions).toHaveLength(1)
  const events = new AgentSession(CANVAS_ID).events()
  expect(events.filter((e) => e.kind === 'turn').map((e) => e.status)).toEqual([
    'failed',
    'failed',
    'failed',
  ])
  expect(events.filter((e) => e.kind === 'error').map((e) => e.appliedTransactions)).toEqual([
    1, 0, 0,
  ])
  view.unmount()
  const restored = renderHook(() => useAgentHarness(deps, CANVAS_ID))
  expect(
    restored.result.current.entries
      .filter((e) => e.kind === 'error')
      .map((e) => e.appliedTransactions),
  ).toEqual([1, 0, 0])
})

it('重试命中 create_elements 复放时回绑 tempId，后续同 episode 重复 tempId 被拦且可用复放真实 ID 建连线', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let attempt = 0
  let replayedPair: readonly string[] = []
  const createCall = (callId: string): ToolCall => ({
    toolName: 'create_elements',
    callId,
    input: {
      elements: [
        {
          tempId: 'tmp-left',
          kind: 'shape',
          shapeKind: 'rectangle',
          text: '节点左',
          position: { x: 40, y: 40 },
          size: { width: 120, height: 60 },
        },
        {
          tempId: 'tmp-right',
          kind: 'shape',
          shapeKind: 'rectangle',
          text: '节点右',
          position: { x: 260, y: 40 },
          size: { width: 120, height: 60 },
        },
      ],
    },
  })
  const runtime: AgentRuntime = {
    async *converse() {
      const episode = 'temp-replay-' + ++attempt
      yield { kind: 'episode-started', episode }
      if (attempt === 1) {
        yield { kind: 'tool-call', episode, call: createCall('c-create-1') }
        yield {
          kind: 'error',
          error: { code: 'network_error', message: '首轮断网', retryable: true },
        }
        yield { kind: 'turn-done' }
        return
      }
      // 1) 复放首轮 create_elements，同时将 tmp-left / tmp-right 回绑进新 episode 的 TempIdMapper
      yield { kind: 'tool-call', episode, call: createCall('c-create-2') }
      // 2) 后续尝试复用已回绑的 tmp-left，应触发 tempId 已绑定校验错误
      yield {
        kind: 'tool-call',
        episode,
        call: {
          toolName: 'create_elements',
          callId: 'c-dup-temp',
          input: {
            elements: [
              {
                tempId: 'tmp-left',
                kind: 'text',
                text: '冲突节点',
                position: { x: 40, y: 200 },
                size: { width: 120, height: 40 },
              },
            ],
          },
        },
      }
      // 3) 使用复放结果返回的真实 ID 建连线成功
      yield {
        kind: 'tool-call',
        episode,
        call: {
          toolName: 'connect_elements',
          callId: 'c-connect-2',
          input: {
            connections: [
              {
                fromId: replayedPair[0],
                toId: replayedPair[1],
                text: '流向',
              },
            ],
          },
        },
      }
      yield { kind: 'turn-done' }
    },
    resume: (_callId, result) => {
      if (result.callId === 'c-create-2' && result.ok) {
        replayedPair = result.affectedIds
      }
    },
    tools: () => [],
  }

  const view = renderHook(() => useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID))
  await act(() => view.result.current.send('创建左右节点并连线'))
  expect(Object.keys(store.getDocument().elements)).toHaveLength(2)

  await act(() => view.result.current.retry())
  const results = new AgentSession(CANVAS_ID)
    .events()
    .filter((event) => event.kind === 'tool-result')
    .map((event) => event.result)
  const dupResult = results.find((res) => res.callId === 'c-dup-temp')
  expect(dupResult).toMatchObject({
    ok: false,
    code: 'invalid_params',
    path: '/elements/0/tempId',
  })
  const all = Object.values(store.getDocument().elements)
  expect(all.filter((el) => el.type === 'shape')).toHaveLength(2)
  expect(all.filter((el) => el.type === 'connector')).toHaveLength(1)
})

it('首轮新建元素被用户删除后再重试，不会复放已删元素而会重新创建', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let attempt = 0
  const createCall = (callId: string): ToolCall => ({
    toolName: 'create_elements',
    callId,
    input: {
      elements: [
        {
          tempId: 'tmp-recreate',
          kind: 'text',
          text: '需重建节点',
          position: { x: 40, y: 40 },
          size: { width: 140, height: 50 },
        },
      ],
    },
  })
  const runtime: AgentRuntime = {
    async *converse() {
      const episode = 'recreate-' + ++attempt
      yield { kind: 'episode-started', episode }
      yield { kind: 'tool-call', episode, call: createCall('c-' + attempt) }
      if (attempt === 1) {
        yield {
          kind: 'error',
          error: { code: 'network_error', message: '首轮失败', retryable: true },
        }
      }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(() => useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID))
  await act(() => view.result.current.send('新建文本'))
  const firstIds = Object.keys(store.getDocument().elements)
  expect(firstIds).toHaveLength(1)

  act(() => {
    store.applyTransaction(buildUserDeleteTransaction(firstIds))
  })
  expect(Object.keys(store.getDocument().elements)).toHaveLength(0)

  await act(() => view.result.current.retry())
  const recreated = Object.values(store.getDocument().elements)
  expect(recreated).toHaveLength(1)
  expect(recreated[0]?.id).not.toBe(firstIds[0])
})

it('受限 MentionScope 下重试恢复首轮已建草稿，可继续更新首轮草稿而不误拦', async () => {
  const store = createCanvasStore()
  const anchor = buildShapeElement({ x: 20, y: 20 }, 'rectangle', '基准卡片')
  const unrelated = buildShapeElement({ x: 520, y: 20 }, 'rectangle', '无关卡片')
  store.applyTransaction(buildUserCreateTransaction([anchor, unrelated]))

  const { panelDeps } = createAppAssembly(store, {
    getMentionedIds: () => [anchor.id],
  })
  let attempt = 0
  let createdDraftId = ''
  const runtime: AgentRuntime = {
    async *converse() {
      const episode = 'draft-scope-' + ++attempt
      yield { kind: 'episode-started', episode }
      if (attempt === 1) {
        yield {
          kind: 'tool-call',
          episode,
          call: {
            toolName: 'create_elements',
            callId: 'c-draft-1',
            input: {
              elements: [
                {
                  tempId: 'tmp-note',
                  kind: 'shape',
                  shapeKind: 'rectangle',
                  text: '首轮补充草稿',
                  position: { x: 220, y: 20 },
                  size: { width: 140, height: 60 },
                },
              ],
            },
          },
        }
        yield {
          kind: 'error',
          error: { code: 'network_error', message: '中途中断', retryable: true },
        }
        yield { kind: 'turn-done' }
        return
      }
      yield {
        kind: 'tool-call',
        episode,
        call: {
          toolName: 'update_elements',
          callId: 'c-draft-2',
          input: {
            updates: [{ elementId: createdDraftId, text: '重试轮完善后的草稿' }],
          },
        },
      }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(() => useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID))
  await act(() => view.result.current.send('只针对这个节点补充细节'))
  createdDraftId = Object.keys(store.getDocument().elements).find(
    (id) => id !== anchor.id && id !== unrelated.id,
  )!
  expect(createdDraftId).toBeTruthy()

  await act(() => view.result.current.retry())
  expect((store.getDocument().elements[createdDraftId] as { text?: string }).text).toBe(
    '重试轮完善后的草稿',
  )
})

it('前次为编辑指令而当前已切到 Ask 只读模式时，retry 提示冲突且不启动执行', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let calls = 0
  const runtime: AgentRuntime = {
    async *converse() {
      calls += 1
      yield { kind: 'episode-started', episode: 'ep-mode-' + calls }
      yield {
        kind: 'error',
        error: { code: 'network_error', message: '连接超时', retryable: true },
      }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(
    ({ mode }: { readonly mode: 'edit' | 'ask' }) =>
      useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID, { writeMode: mode }),
    { initialProps: { mode: 'edit' as 'edit' | 'ask' } },
  )

  await act(() => view.result.current.send('新增流程节点'))
  expect(calls).toBe(1)
  expect(view.result.current.canRetry).toBe(true)

  view.rerender({ mode: 'ask' })
  await act(() => view.result.current.retry())

  expect(calls).toBe(1)
  expect(view.result.current.notice).toContain('「Ask 只读」模式')
  expect(view.result.current.canRetry).toBe(true)
})

it('detachForSwitch 在 store.reset 之前核对已提交事务并写入中断记录', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let releaseStream!: () => void
  const waitTurn = new Promise<void>((resolve) => {
    releaseStream = resolve
  })
  const runtime: AgentRuntime = {
    async *converse() {
      yield { kind: 'episode-started', episode: 'ep-switch-reconcile' }
      yield {
        kind: 'tool-call',
        episode: 'ep-switch-reconcile',
        call: {
          toolName: 'create_elements',
          callId: 'c-before-switch',
          input: {
            elements: [
              {
                tempId: 'tmp-1',
                kind: 'text',
                text: '切换前已提交',
                position: { x: 20, y: 20 },
                size: { width: 120, height: 40 },
              },
            ],
          },
        },
      }
      await waitTurn
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(() => useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID))
  const sendPromise = view.result.current.send('创建一个文本后挂起')

  await waitFor(() => {
    expect(store.getSnapshot().transactions).toHaveLength(1)
    expect(view.result.current.busy).toBe(true)
  })

  act(() => {
    view.result.current.detachForSwitch?.('切换画布，生成已中断')
    store.reset()
  })
  releaseStream()
  await act(() => sendPromise)

  const events = new AgentSession(CANVAS_ID).events()
  const interruptedTurn = events.find((e) => e.kind === 'turn' && e.status === 'interrupted')
  const interruptedError = events.find(
    (e) => e.kind === 'error' && e.message.includes('切换画布，生成已中断'),
  )
  expect(interruptedTurn).toBeDefined()
  expect(interruptedError).toBeDefined()
  expect(interruptedError?.kind === 'error' ? interruptedError.message : '').toContain(
    '本轮已应用 1 个事务',
  )
})

it('跨标签页 storage 事件在空闲时自动重新加载最新会话历史，接管锁时不覆盖新历史', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  // 模拟先被另一标签页持有锁
  window.localStorage.setItem(
    lockKey(),
    JSON.stringify({ owner: 'other-tab-owner', expiresAt: Date.now() + CANVAS_AGENT_LOCK_TTL_MS }),
  )

  const view = renderHook(() => useAgentHarness(panelDeps, CANVAS_ID))
  await waitFor(() => {
    expect(view.result.current.locked).toBe(true)
  })

  // 另一标签页写入新历史并释放锁
  const otherTab = new AgentSession(CANVAS_ID)
  otherTab.append({
    kind: 'user',
    turnId: 't-remote',
    text: '另一标签页的提问',
  })
  otherTab.append({
    kind: 'assistant',
    turnId: 't-remote',
    text: '另一标签页的回复',
  })
  otherTab.append({ kind: 'turn', turnId: 't-remote', status: 'finished' })
  otherTab.flush()

  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: agentSessionStorageKey(CANVAS_ID) }))
  })

  await waitFor(() => {
    expect(
      view.result.current.entries.some((e) => e.kind === 'user' && e.text === '另一标签页的提问'),
    ).toBe(true)
    expect(
      view.result.current.entries.some(
        (e) => e.kind === 'agent-text' && e.text === '另一标签页的回复',
      ),
    ).toBe(true)
  })

  // 释放另一标签页的锁并等待接管，确认接管后不会用旧内存覆盖其他标签页记录
  window.localStorage.removeItem(lockKey())
  await waitFor(
    () => {
      expect(view.result.current.locked).toBe(false)
    },
    { timeout: 3000 },
  )
  const persisted = new AgentSession(CANVAS_ID).events()
  expect(persisted.some((e) => e.kind === 'user' && e.text === '另一标签页的提问')).toBe(true)
})

it('loop_detected 熔断触发后记录可重试错误与已提交事务数，且保持 lastCompletedTurn 为 null', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const runtime: AgentRuntime = {
    async *converse() {
      yield { kind: 'episode-started', episode: 'ep-loop-guard' }
      // 第 1 步成功提交 1 条事务，随后连续 3 步触发相同工具错误以触发 loop_detected 熔断
      yield {
        kind: 'tool-call',
        episode: 'ep-loop-guard',
        call: {
          callId: 'c-ok',
          toolName: 'create_elements',
          input: {
            elements: [
              {
                tempId: 'tmp-ok',
                kind: 'text',
                text: '熔断前已创建',
                position: { x: 20, y: 20 },
                size: { width: 120, height: 40 },
              },
            ],
          },
        },
      }
      for (let i = 1; i <= 3; i += 1) {
        yield {
          kind: 'tool-call',
          episode: 'ep-loop-guard',
          call: {
            callId: `c-bad-${i}`,
            toolName: 'update_elements',
            input: { updates: [{ elementId: 'missing-id', text: '不会成功' }] },
          },
        }
      }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(() => useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID))
  await act(() => view.result.current.send('创建后触发连续错误熔断'))

  expect(view.result.current.lastCompletedTurn).toBeNull()
  expect(view.result.current.lastStopReason).toBe('loop_detected')
  const errEntry = view.result.current.entries.find((e) => e.kind === 'error')
  expect(errEntry).toBeDefined()
  expect(errEntry?.kind === 'error' ? errEntry.retryable : false).toBe(true)
  expect(errEntry?.kind === 'error' ? errEntry.appliedTransactions : -1).toBe(1)
})

it('远端水合在首轮执行期间返回时，后续 session.flush 保留远端历史前缀不被覆盖', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  let resolveRemoteFetch!: () => void
  const remoteFetchGate = new Promise<void>((resolve) => {
    resolveRemoteFetch = resolve
  })
  let releaseTurn!: () => void
  const turnGate = new Promise<void>((resolve) => {
    releaseTurn = resolve
  })

  const syncedBodies: Array<readonly { readonly kind: string; readonly text?: string }[]> = []
  const remoteEvents = [
    { kind: 'user', id: 'remote-u1', at: 10, turnId: 'remote-t1', text: '远端既有提问' },
    { kind: 'assistant', id: 'remote-a1', at: 11, turnId: 'remote-t1', text: '远端既有回答' },
    { kind: 'turn', id: 'remote-end1', at: 12, turnId: 'remote-t1', status: 'finished' },
  ]

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.includes(`/api/db/agent-sessions/${CANVAS_ID}`)) {
      if ((init?.method ?? 'GET') === 'GET') {
        await remoteFetchGate
        return new Response(JSON.stringify({ events: remoteEvents }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (init?.method === 'PUT') {
        const parsed = JSON.parse(String(init.body ?? '{}')) as {
          events?: Array<{ kind: string; text?: string }>
        }
        syncedBodies.push(parsed.events ?? [])
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 })
  })

  const runtime: AgentRuntime = {
    async *converse() {
      yield { kind: 'episode-started', episode: 'ep-local-busy' }
      yield { kind: 'text-delta', text: '本地进行中回复' }
      await turnGate
      yield { kind: 'text-done' }
      yield { kind: 'turn-done' }
    },
    resume: () => {},
    tools: () => [],
  }

  const view = renderHook(() =>
    useAgentHarness({ ...panelDeps, runtime }, CANVAS_ID, { enableRemoteSync: true }),
  )

  // 远端水合尚未返回前立即发起本地对话（进入 busy）
  const sendPromise = view.result.current.send('本地新指令')
  await waitFor(() => {
    expect(view.result.current.busy).toBe(true)
  })

  // 在本轮执行期间释放远端水合响应
  resolveRemoteFetch()
  await waitFor(() => {
    expect(syncedBodies.length).toBeGreaterThanOrEqual(1)
  })

  // 释放本地轮次，触发 text-done 与 turn-finished 多次 session.flush()
  releaseTurn()
  await act(() => sendPromise)

  // 每次远端同步（含最后一笔）都必须保留远端历史前缀
  expect(syncedBodies.length).toBeGreaterThanOrEqual(2)
  for (const body of syncedBodies) {
    expect(body.some((e) => e.kind === 'user' && e.text === '远端既有提问')).toBe(true)
    expect(body.some((e) => e.kind === 'assistant' && e.text === '远端既有回答')).toBe(true)
  }

  // localStorage 与界面视图均完整保留远端历史 + 本轮新对话
  const persisted = new AgentSession(CANVAS_ID).events()
  expect(persisted.some((e) => e.kind === 'user' && e.text === '远端既有提问')).toBe(true)
  expect(persisted.some((e) => e.kind === 'user' && e.text === '本地新指令')).toBe(true)
  expect(persisted.some((e) => e.kind === 'assistant' && e.text === '本地进行中回复')).toBe(true)

  await waitFor(() => {
    expect(
      view.result.current.entries.some((e) => e.kind === 'user' && e.text === '远端既有提问'),
    ).toBe(true)
    expect(
      view.result.current.entries.some((e) => e.kind === 'user' && e.text === '本地新指令'),
    ).toBe(true)
  })
})
