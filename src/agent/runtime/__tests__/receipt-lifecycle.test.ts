import { expect, it, vi } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import type { ScriptedRuntime } from '../../../shared/agent-runtime'
import { AgentHarness } from '../../harness'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '..'
import type { CanvasWriteMode } from '..'
import type { ProviderRuntime } from '../providers/runtime'

async function exercise(
  prompt: string,
  at: 'stop' | 'timeout' | 'throw' | 'none' = 'none',
  writeMode: CanvasWriteMode = 'edit',
) {
  const store = createCanvasStore()
  let requests = 0
  const exposedToolNames: string[][] = []
  const { panelDeps } = createAppAssembly(store, {
    writeMode,
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          tools?: Array<{ function?: { name?: string } }>
        }
        exposedToolNames.push(
          (body.tools ?? []).map((t) => t.function?.name).filter((n): n is string => Boolean(n)),
        )
        const i = ++requests
        const delta =
          i === 1
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: 'c' + i,
                    type: 'function',
                    function: { name: 'create_elements', arguments: JSON.stringify(budgetCard(i)) },
                  },
                ],
              }
            : { content: '已说明预算情况。' }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    }),
  })
  const settle = vi.spyOn(panelDeps.runtime as ProviderRuntime, 'settleReceipt')
  const harness = new AgentHarness({
    ...panelDeps,
    maxSteps: 4,
    context: (ids) => {
      if (at === 'throw' && store.getSnapshot().transactions.length) throw Error('上下文中断')
      return panelDeps.context?.(ids)
    },
  })
  let text = ''
  let reason: string | undefined
  const events: string[] = []
  for await (const event of harness.send(prompt)) {
    events.push(event.kind)
    if (event.kind === 'turn-finished') reason = event.stopReason
    if (at === 'timeout' && event.kind === 'tool-finished')
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
    if (event.kind === 'text-delta') text += event.text
    if (at === 'stop' && event.kind === 'tool-finished') harness.stop()
  }
  return {
    requests,
    exposedToolNames,
    events,
    text,
    reason,
    transactions: store.getSnapshot().transactions.length,
    settlements: settle.mock.calls.length,
  }
}

function budgetCard(i: number) {
  return {
    elements: [
      {
        kind: 'text',
        tempId: 'tmp-review-' + i,
        text: '预算 ' + i,
        position: { x: 250 * i, y: 0 },
        size: { width: 130, height: 60 },
      },
    ],
  }
}

it.each([
  ['max_steps', 'turn-finished'],
  ['loop_detected', 'turn-finished'],
  ['error', 'turn-finished'],
  ['max_duration', 'turn-finished'],
  ['completed', 'turn-finished'],
  ['stop', 'turn-aborted'],
  ['stopBeforeNext', 'turn-aborted'],
  ['throw', 'turn-failed'],
])('converse 在提交后 %s，按最终画布结算一次并保留终态', async (exit, terminal) => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store, { runtimeProvider: createMockRuntimeProvider() })
  const runtime = panelDeps.runtime as ScriptedRuntime
  const first = { toolName: 'create_elements', callId: 'first', input: budgetCard(1) }
  const next = { ...first, callId: 'next', input: exit === 'loop_detected' ? {} : budgetCard(2) }
  const initial = { kind: 'call', call: first } as const
  if (exit === 'error') {
    runtime.load([
      initial,
      { kind: 'fail', error: { code: 'network_error', message: '连接中断', retryable: true } },
    ])
  } else if (exit === 'completed') runtime.load([initial])
  else runtime.load([initial, { kind: 'call', call: next }])
  const harness = new AgentHarness({
    ...panelDeps,
    maxSteps: exit === 'max_steps' ? 1 : 2,
    maxConsecutiveToolErrors: 1,
    context: () => {
      if (exit === 'throw' && store.getSnapshot().transactions.length) throw Error('上下文中断')
      return panelDeps.context?.()
    },
  })
  const events = []
  try {
    for await (const event of harness.send('在图上改预算')) {
      events.push(event)
      if (event.kind === 'tool-finished') {
        if (exit === 'stop') harness.stop()
        if (exit === 'max_duration') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
      }
      if (exit === 'stopBeforeNext' && event.kind === 'tool-started' && event.call === next)
        harness.stop()
    }
  } finally {
    vi.restoreAllMocks()
  }
  expect(store.getSnapshot().transactions).toHaveLength(1)
  expect(events.slice(-3).map((event) => event.kind)).toEqual(['text-delta', 'text-done', terminal])
  if (terminal === 'turn-finished') expect(events.at(-1)).toMatchObject({ stopReason: exit })
  if (terminal === 'turn-failed') expect(events.at(-1)).toMatchObject({ message: '上下文中断' })
  const text = events
    .filter((e) => e.kind === 'text-delta')
    .map((e) => e.text)
    .join('')
  expect(text.match(/新增「预算 1」/gu)).toHaveLength(1)
  expect(text).not.toContain('预算 2')
})

it('converse 成功时保留规划器的完整答复，下一轮问答不复用旧提交', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store, { runtimeProvider: createMockRuntimeProvider() })
  const runtime = panelDeps.runtime as ScriptedRuntime
  const harness = new AgentHarness(panelDeps)
  runtime.load([
    { kind: 'call', call: { toolName: 'create_elements', callId: 'first', input: budgetCard(1) } },
    { kind: 'say', text: '已添加预算 1。' },
  ])
  let text = ''
  for await (const event of harness.send('在图上改预算'))
    if (event.kind === 'text-delta') text += event.text
  expect(text).toBe('已添加预算 1。')
  runtime.load([{ kind: 'say', text: '你好。' }])
  text = ''
  for await (const event of harness.send('你好'))
    if (event.kind === 'text-delta') text += event.text
  expect(text).toBe('你好。')
  expect(store.getSnapshot().transactions).toHaveLength(1)
})

it('Ask 只读模式物理裁剪写工具，即使模型强行发来 create_elements 也零提交并保留回复原文', async () => {
  const out = await exercise('在图上新增一张预算卡片', 'none', 'ask')
  expect(out.transactions).toBe(0)
  expect(out.exposedToolNames[0]).not.toContain('create_elements')
  expect(out.exposedToolNames[0]).not.toContain('delete_elements')
  expect(out.exposedToolNames[0]).toContain('search_elements')
  expect(out.exposedToolNames[0]).toContain('inspect_canvas')
  expect(out.text).toBe('已说明预算情况。')
})

it('取消时已经生效的改动结算一次，先于终止事件', async () => {
  const out = await exercise('在图上改预算', 'stop')
  expect(out.transactions).toBe(1)
  expect(out.events.slice(-3)).toEqual(['text-delta', 'text-done', 'turn-aborted'])
  expect(out.text.match(/新增「预算 1」/gu)).toHaveLength(1)
  expect(out.requests).toBe(1)
})

it('分步入口提交后抛错时只在 Runtime 清理前结算一次', async () => {
  const out = await exercise('在图上改预算', 'throw')
  expect(out).toMatchObject({ requests: 1, transactions: 1, settlements: 1 })
  expect(out.events.slice(-3)).toEqual(['text-delta', 'text-done', 'turn-failed'])
  expect(out.text.match(/新增「预算 1」/gu)).toHaveLength(1)
})

it('超时保留已提交证据和原停止原因，不追加请求', async () => {
  try {
    const out = await exercise('在图上改预算', 'timeout')
    expect(out).toMatchObject({ reason: 'max_duration', transactions: 1, requests: 1 })
    expect(out.events.slice(-3)).toEqual(['text-delta', 'text-done', 'turn-finished'])
    expect(out.text.match(/新增「预算 1」/gu)).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
  }
})
