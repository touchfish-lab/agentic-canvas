import { it, expect, vi } from 'vitest'
import { ProviderRuntime } from '../providers/runtime'
import { planStep } from '../step-planner'
import { turnConvergence } from '../../harness/middleware'
import { summarizeEpisodeRecords, visibleReply } from '../../panel/sessionView'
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
  expect(
    summarizeEpisodeRecords([first, { ...retry, toolName: 'inspect_canvas' }]).hasFailure,
  ).toBe(true)
})
