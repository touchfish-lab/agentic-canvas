import { expect, it, vi } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import type { ScriptedRuntime } from '../../../shared/agent-runtime'
import { AgentHarness } from '../../harness'
import { createMockRuntimeProvider, createOpenAICompatibleProvider } from '..'
import type { ProviderRuntime } from '../providers/runtime'

// 故意让模型无视权限，核对最终落库结果和事件顺序，不能只检查提示文本。
async function exercise(
  prompt: string,
  at: 'start' | 'dispatch' | 'after' | 'stop' | 'timeout' | 'throw' | 'none' = 'none',
  steer = '不要再修改画布，只解释预算。',
) {
  const store = createCanvasStore()
  let requests = 0
  const { panelDeps } = createAppAssembly(store, {
    runtimeProvider: createOpenAICompatibleProvider({
      fetchImpl: async () => {
        const i = ++requests
        const write = i === 1 || (i === 2 && at === 'after')
        const delta = write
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
          : { content: '已全部完成。' }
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
  let queued = false
  for await (const event of harness.send(prompt)) {
    events.push(event.kind)
    if (event.kind === 'turn-finished') reason = event.stopReason
    if (at === 'timeout' && event.kind === 'tool-finished')
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
    if (event.kind === 'text-delta') text += event.text
    if (at === 'stop' && event.kind === 'tool-finished') harness.stop()
    if (
      !queued &&
      ((at === 'start' && event.kind === 'turn-started') ||
        (at === 'dispatch' && event.kind === 'tool-started') ||
        (at === 'after' && event.kind === 'tool-finished'))
    ) {
      queued = harness.steer(steer)
      expect(queued).toBe(true)
    }
  }
  return {
    requests,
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

const holds = [
  '等我同意了再动手',
  '先发个方案给我审核',
  '先不要执行任何操作',
  '等我说可以',
  '我说开始再画',
  '等我确认后再改',
  '先别动',
  '先不要改预算',
]
it.each(holds.flatMap((s) => [s + '，在图上改预算', '在图上改预算，' + s]))(
  '等待确认时首个写入也不得提交 %s',
  async (input) => {
    const out = await exercise(input)
    expect(out.transactions).toBe(0)
    expect(out.requests).toBe(2)
    expect(out.text).not.toContain('已全部完成')
  },
)

it.each(['start', 'dispatch'] as const)('中途撤回在 %s 到达时先于提交生效', async (at) => {
  const out = await exercise('在图上改预算', at)
  expect(out.transactions).toBe(0)
})

it('第一笔提交后撤回只结算已经生效的操作', async () => {
  const out = await exercise('在图上改预算', 'after')
  expect(out.transactions).toBe(1)
  expect(out.text.match(/新增「预算 1」/gu)).toHaveLength(1)
  expect(out.text).not.toContain('预算 2')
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

it.each([
  '在图上改预算之前需要做什么？',
  '请问在图上改预算要几步？',
  '先告诉我在图上改预算需要什么权限？',
])('咨询操作条件不产生画布写入 %s', async (prompt) => {
  expect((await exercise(prompt)).transactions).toBe(0)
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

it.each(['不要同时在图上改预算', '不要再擅自修改预算', '严禁又并且改预算', '不要另外动预算'])(
  '连接词不能使同一对象的禁令失效 %s',
  async (ban) => {
    const out = await exercise('在图上改预算，' + ban)
    expect(out.transactions).toBe(0)
  },
)
it.each(['暂时先别画了', '先不要改预算', '等我确认', '请先别动'])(
  '撤回优先于追加独立绘图 %s',
  async (ban) => {
    const out = await exercise('不要改图，另外生成一张流程图，' + ban)
    expect(out.transactions).toBe(0)
  },
)
