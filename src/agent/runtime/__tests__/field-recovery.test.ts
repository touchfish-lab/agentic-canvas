import { it, expect, vi } from 'vitest'
import { ProviderRuntime } from '../providers/runtime'
import { planStep } from '../step-planner'
import { turnConvergence } from '../../harness/middleware'
import {
  deriveLiveExecutionStatus,
  summarizeEpisodeRecords,
  visibleReply,
} from '../../panel/sessionView'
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
  expect(events).toContainEqual({ kind: 'text-delta', text: '已完成' })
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
