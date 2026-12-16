import { it, expect, vi } from 'vitest'
import { OpenAICompatibleAdapter } from '../providers/openai'
import { providerHttpFailure } from '../providerErrors'
import { ProviderRuntime } from '../providers/runtime'
import { planStep } from '../step-planner'
import { turnConvergence } from '../../harness/middleware'
import {
  deriveLiveExecutionStatus,
  summarizeEpisodeRecords,
  visibleReply,
} from '../../panel/sessionView'

function streamTools(calls: [string, string, string][], text = '', done = true) {
  const tool_calls = calls.map(([id, name, args], index) => ({
    id,
    index,
    function: { name, arguments: args },
  }))
  const data = JSON.stringify({ choices: [{ delta: { content: text, tool_calls } }] })
  return new Response('data: ' + data + '\n\n' + (done ? 'data: [DONE]\n\n' : ''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

function streamingRuntime(responses: Response[]) {
  const requests: Array<{
    messages: Array<{ role: string; content: string; tool_call_id?: string }>
  }> = []
  const adapter = new OpenAICompatibleAdapter({
    fetchImpl: async (_, init) => {
      requests.push(JSON.parse(String(init.body)))
      const response = responses.shift()
      if (!response) throw new Error('超出预期请求次数')
      return response
    },
  })
  const runtime = new ProviderRuntime(adapter, 'test', {
    list: () => [],
    execute: vi.fn(),
    dryRun: vi.fn(),
  })
  return { runtime, requests }
}

it.each([true, false])('SSE 截断后保留已执行步骤并丢弃当前批次，含结束标记 %s', async (done) => {
  const intro = '接下来补齐连线。'
  const { runtime, requests } = streamingRuntime([
    streamTools([['prior', 'delete_elements', '{"elementIds":["old"]}']]),
    streamTools(
      [
        ['buffered', 'update_elements', '{"updates":[]}'],
        ['broken', 'connect_elements', '{"connections":[{"fromId":"a"'],
      ],
      intro,
      done,
    ),
    streamTools(
      [['fixed', 'connect_elements', '{"connections":[{"fromId":"a","toId":"b"}]}']],
      intro,
    ),
    streamTools([], '完成'),
  ])
  runtime.beginTurn({ message: '调整连线', context: '画布结构' })
  const events = []
  for (let step = 0; step < 3; step++) {
    await runtime.prepareStep(planStep)
    for await (const event of runtime.streamStep()) {
      events.push(event)
      if (event.kind === 'tool-call') {
        const { callId, toolName } = event.call
        runtime.resume(callId, { ok: true, callId, toolName, affectedIds: [], summary: '已执行' })
      }
    }
  }
  expect(events.filter((e) => e.kind === 'error')).toEqual([])
  expect(events.filter((e) => e.kind === 'tool-call').map((e) => e.call.callId)).toEqual([
    'prior',
    'fixed',
  ])
  expect(events.filter((e) => e.kind === 'text-delta').map((e) => e.text)).toEqual([intro, '完成'])
  const preview = events.findIndex(
    (e) => e.kind === 'tool-call-args-delta' && e.callId === 'broken',
  )
  expect(preview).toBeGreaterThan(-1)
  expect(events[preview + 1]?.kind).toBe('request')
  const retry = requests[2]!.messages
  expect(retry[0]?.content).toContain('画布结构')
  expect(retry[0]?.content).toContain('每批最多 12 个元素')
  expect(retry.slice(1)).toEqual(requests[1]!.messages.slice(1))
  expect(retry.at(-1)?.tool_call_id).toBe('prior')
  const joined = requests[3]!.messages
  expect(joined[0]?.content).not.toContain('整批未执行')
  expect(joined.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual([
    'prior',
    'fixed',
  ])
  expect(joined.filter((m) => m.content === intro)).toHaveLength(1)
})

it.each(['', '开始修改。'])(
  '参数流连接重置，仅在未输出正文时拆批重试，前言为「%s」',
  async (intro) => {
    const first = streamTools([['broken', 'create_elements', '{"elements":[']], intro, false)
    const chunk = new Uint8Array(await first.arrayBuffer())
    const reset = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk)
      },
      pull(controller) {
        controller.error(new TypeError('terminated'))
      },
    })
    const { runtime, requests } = streamingRuntime([
      new Response(reset, { headers: first.headers }),
      streamTools([['fixed', 'create_elements', '{"elements":[{"text":"A"}]}']]),
    ])
    runtime.beginTurn({ message: '创建便签' })
    await runtime.prepareStep(planStep)
    const events = []
    for await (const event of runtime.streamStep()) events.push(event)
    expect(events.some((e) => e.kind === 'tool-call-args-delta')).toBe(true)
    expect(events.some((e) => e.kind === 'error')).toBe(Boolean(intro))
    expect(events.filter((e) => e.kind === 'tool-call').map((e) => e.call.callId)).toEqual(
      intro ? [] : ['fixed'],
    )
    expect(requests).toHaveLength(intro ? 1 : 2)
    if (!intro) expect(requests[1]?.messages[0]?.content).toContain('每批最多 12 个元素')
  },
)

it.each([
  ['', ''],
  ['开始修改。', ''],
  ['开始修改。', '开始修改。  '],
])('重试只返回空内容或重复前言时报告未执行（%s → %s）', async (intro, repeated) => {
  const { runtime, requests } = streamingRuntime([
    streamTools([['broken', 'create_elements', '{"elements":[']], intro),
    streamTools([], repeated),
  ])
  const events = []
  for await (const event of runtime.converse({ message: '创建便签' })) events.push(event)
  expect(requests).toHaveLength(2)
  expect(
    events
      .filter((e) => e.kind === 'text-delta')
      .map((e) => e.text)
      .join(''),
  ).toBe(intro)
  expect(events.find((e) => e.kind === 'error')?.error).toMatchObject({
    code: 'provider_error',
    message: expect.stringContaining('未执行'),
  })
})

it.each([
  ['', '已新增 12 张便签。'],
  ['开始修改。', '开始修改。需要先调整哪个分区？'],
])('工具重试仅返回正文时保留澄清并说明执行状态（%s → %s）', async (intro, reply) => {
  const { runtime, requests } = streamingRuntime([
    streamTools([['broken', 'create_elements', '{"elements":[']], intro),
    streamTools([], reply),
  ])
  runtime.beginTurn({ message: '创建便签' })
  await runtime.prepareStep(planStep)
  const events = []
  for await (const event of runtime.streamStep()) events.push(event)
  expect(requests).toHaveLength(2)
  expect(events.some((e) => e.kind === 'error' || e.kind === 'tool-call')).toBe(false)
  const text = events
    .filter((e) => e.kind === 'text-delta')
    .map((e) => e.text)
    .join('')
  expect(visibleReply(text)).toBe(reply + '\n\n【系统提示】本次重试未执行任何画布操作。')
})

it('已发出参数预览后，普通 HTTP 502 即使提及网络中断也不触发拆批重试', async () => {
  let attempts = 0
  const runtime = new ProviderRuntime(
    {
      id: 'openai-compatible',
      async *stream() {
        attempts++
        yield {
          kind: 'tool-call-args-delta',
          callId: 'a',
          toolName: 'create_elements',
          delta: '{',
          partialJson: '{',
        }
        throw providerHttpFailure(502, 'network interrupted')
      },
    },
    'test',
    { list: () => [], execute: vi.fn(), dryRun: vi.fn() },
  )
  runtime.beginTurn({ message: '创建便签' })
  await runtime.prepareStep(planStep)
  const events = []
  for await (const event of runtime.streamStep()) events.push(event.kind)
  expect(attempts).toBe(1)
  expect(events).toEqual(['tool-call-args-delta', 'error', 'step-done'])
})

it('重试前取消会停止请求，下一轮连续截断仅重试一次', async () => {
  const { runtime, requests } = streamingRuntime(
    Array.from({ length: 3 }, () => streamTools([['broken', 'create_elements', '{"elements":[']])),
  )
  const controller = new AbortController()
  runtime.setAbortSignal(controller.signal)
  runtime.beginTurn({ message: '创建便签' })
  await runtime.prepareStep(planStep)
  const errors = []
  for await (const event of runtime.streamStep()) {
    if (event.kind === 'request') controller.abort()
    if (event.kind === 'error') errors.push(event.error.code)
  }
  expect(errors).toEqual(['aborted'])
  expect(requests).toHaveLength(1)
  runtime.endTurn()
  runtime.clearAbortSignal(controller.signal)
  for await (const event of runtime.converse({ message: '重新创建' })) {
    if (event.kind === 'error') errors.push(event.error.code)
  }
  expect(errors).toEqual(['aborted', 'provider_error'])
  expect(requests).toHaveLength(3)
  expect(requests[1]?.messages[0]?.role).toBe('user')
  expect(requests[2]?.messages[0]?.content).toContain('每批最多 12 个元素')
})

it.each(['HTTP 502', 'invalid JSON', '流中断'])('无文本输出时仅重试一次 %s', async (message) => {
  let calls = 0
  const runtime = new ProviderRuntime(
    {
      id: 'openai-compatible',
      async *stream(request) {
        calls++
        if (calls === 1) throw new Error(message)
        if (message === 'invalid JSON') expect(request.system).toContain('拆分')
        yield { kind: 'text-delta', text: '已完成' }
      },
    },
    'test',
    { list: () => [], execute: vi.fn(), dryRun: vi.fn() },
  )
  runtime.beginTurn({ message: '画流程图' })
  await runtime.prepareStep(planStep)
  const events = []
  for await (const e of runtime.streamStep()) events.push(e)
  expect(calls).toBe(2)
  expect(events.filter((e) => e.kind === 'text-delta')).toEqual([
    { kind: 'text-delta', text: '已完成' },
  ])
  expect(events.some((e) => e.kind === 'error')).toBe(false)
})
it('相同目标即使换序，仍在第六次提醒、第八次停止', () => {
  const guard = turnConvergence()
  for (let i = 1; i <= 8; i++) {
    const call = {
      toolName: 'update_elements',
      callId: String(i),
      input: { updates: (i % 2 ? ['a', 'b'] : ['b', 'a']).map((elementId) => ({ elementId })) },
    }
    const { stop, result } = guard(call, { ...call, ok: true, affectedIds: [] })
    expect(stop).toBe(i === 8)
    expect(result.ok && !!result.summary).toBe(i >= 6)
  }
})
it('对话隐藏协议内容且保留代码块', () => {
  expect(visibleReply('示例 `x=120` 和 `strokeStyle: dashed`')).toBe(
    '示例 `x=120` 和 `strokeStyle: dashed`',
  )
  expect(
    visibleReply(
      '[System: Empty message content sanitised to satisfy protocol]strokeStyle: dashed x=120',
    ),
  ).toBe('')
})
it('同轮重试成功清除失败标记，其他工具成功不抵消错误', () => {
  const first = {
    callId: 'c1',
    episode: 'e',
    inputSummary: '{}',
    toolName: 'update_elements',
    status: 'failure' as const,
  }
  const retry = {
    ...first,
    callId: 'c2',
    status: 'success' as const,
    result: { ok: true as const, affectedIds: [], callId: 'c2', toolName: first.toolName },
  }
  expect(summarizeEpisodeRecords([first, retry]).hasFailure).toBe(false)
  const input = { text: 'a'.repeat(150), elementId: 'A' }
  expect(
    summarizeEpisodeRecords([
      { ...first, input },
      { ...retry, input: { ...input, elementId: 'B' } },
    ]).hasFailure,
  ).toBe(true)
  expect(
    summarizeEpisodeRecords([
      { ...first, input },
      { ...retry, input },
    ]).hasFailure,
  ).toBe(false)
  expect(
    summarizeEpisodeRecords([first, { ...retry, toolName: 'inspect_canvas' }]).hasFailure,
  ).toBe(true)
})

it('搜索状态显示 queries 第一项', () => {
  expect(
    deriveLiveExecutionStatus([
      {
        callId: 'w',
        episode: 'e',
        status: 'running',
        toolName: 'web_search',
        inputSummary: JSON.stringify({ queries: ['赛程表', '其他'] }),
      },
    ])?.query,
  ).toBe('赛程表')
})

it('交替排版、连线、高亮和更新同一组目标仍收敛', () => {
  const guard = turnConvergence()
  const sequence = [
    { toolName: 'arrange_elements', input: { elementIds: ['a', 'b'] } },
    { toolName: 'connect_elements', input: { connections: [{ fromId: 'a', toId: 'b' }] } },
    { toolName: 'update_elements', input: { updates: [], highlightPath: ['b', 'a'] } },
    { toolName: 'update_elements', input: { updates: [{ elementId: 'a' }, { elementId: 'b' }] } },
  ]
  for (let i = 0; i < 8; i++) {
    const call = { ...sequence[i % 4]!, callId: String(i) }
    expect(guard(call, { ...call, ok: true, affectedIds: [] }).stop).toBe(i === 7)
  }
})
it('相同内容更换临时 ID 仍收敛，不同内容受编辑总量限制，查询不计数', () => {
  for (const same of [true, false]) {
    const guard = turnConvergence()
    const limit = same ? 8 : 24
    for (let i = 1; i <= limit; i++) {
      const call = {
        callId: String(i),
        toolName: 'create_elements',
        input: { elements: [{ kind: 'shape', tempId: 'tmp-' + i, text: same ? 'A' : String(i) }] },
      }
      const result = { ...call, ok: true as const, affectedIds: [] }
      guard({ ...call, toolName: 'inspect_canvas' }, result)
      const decision = guard(call, result)
      expect(decision.stop).toBe(i === limit)
      expect(decision.result.ok && !!decision.result.summary).toBe(i >= (same ? 6 : 20))
    }
  }
})

it.each([
  ['web_search', { queries: ['  ', '"LOL S16"\n 赛程', '另一项'] }, '"LOL S16" 赛程'],
  ['web_search', { queries: ['a'.repeat(47) + '🔎详情'] }, 'a'.repeat(47) + '🔎'],
  ['research_web', { style: 'cinematic', topic: '「产品」 "发布会"' }, '「产品」 "发布会"'],
  ['research_web', { topic: '  ' }, undefined],
  ['search_elements', { query: '本地搜索' }, undefined],
] as const)('搜索状态优先读取 %s 的完整入参 %j', (toolName, input, expected) => {
  expect(
    deriveLiveExecutionStatus([
      {
        toolName,
        input,
        status: 'running',
        episode: 'e',
        callId: 'w',
        inputSummary: '{"queries":["被截断…',
      },
    ])?.query,
  ).toBe(expected)
})

it.each([
  [JSON.stringify({ query: '搜索 "时间表"' }), '搜索 "时间表"'],
  [JSON.stringify({ keyword: '  第一天\n赛程  ' }), '第一天 赛程'],
  ['{"queries":["未闭合…', undefined],
  ['null', undefined],
  ['{"queries":[123,{}]}', undefined],
])('缺少原始搜索入参时只使用可解析的摘要 %s', (inputSummary, expected) => {
  expect(
    deriveLiveExecutionStatus([
      {
        toolName: 'web_search',
        inputSummary,
        status: 'running',
        episode: 'e',
        callId: 'w',
      },
    ])?.query,
  ).toBe(expected)
})
