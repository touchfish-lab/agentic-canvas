import { describe, expect, it } from 'vitest'
import type { ToolCall, ToolExecutionResult } from '../../../../shared/tool-protocol'
import { planStep } from '../../step-planner'
import { ProviderRuntime } from '../runtime'
import type { ProviderAdapter, ProviderStreamRequest } from '../types'

const call: ToolCall = {
  callId: 'step-call',
  toolName: 'create_elements',
  input: { elements: [] },
}

function success(resultCall: ToolCall): ToolExecutionResult {
  return {
    ok: true,
    toolName: resultCall.toolName,
    callId: resultCall.callId,
    affectedIds: ['e-step'],
    transaction: {
      id: 'tx-step',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-step',
      hlc: { physical: 1, counter: 1 },
      operations: [],
    },
    summary: '已创建',
  }
}

function registry() {
  return {
    list: () => [],
    execute: async () => {
      throw new Error('no')
    },
    dryRun: async () => {
      throw new Error('no')
    },
  }
}

const adapter: ProviderAdapter = {
  id: 'openai-compatible',
  async *stream(request: ProviderStreamRequest) {
    if (request.messages.some((message) => message.role === 'tool')) {
      yield { kind: 'text-delta' as const, text: '工具完成' }
    } else {
      yield { kind: 'tool-call' as const, call }
    }
    yield { kind: 'done' as const }
  },
}

describe('ProviderRuntime step mode', () => {
  it('Harness 驱动 prepare → stream → resume → prepare', async () => {
    const runtime = new ProviderRuntime(adapter, 'test-model', registry())
    runtime.beginTurn({ message: '创建' })

    const first = await runtime.prepareStep(planStep)
    expect(first.request.messages.at(-1)).toEqual({ role: 'user', content: '创建' })
    const firstEvents = []
    for await (const event of runtime.streamStep()) firstEvents.push(event)
    expect(firstEvents.some((event) => event.kind === 'tool-call')).toBe(true)

    runtime.resume('step-call', success(call))
    const second = await runtime.prepareStep(planStep)
    expect(second.request.messages.some((message) => message.role === 'tool')).toBe(true)
    const secondEvents = []
    for await (const event of runtime.streamStep()) secondEvents.push(event)
    expect(secondEvents.some((event) => event.kind === 'text-delta')).toBe(true)
    runtime.endTurn()
  })
})

it.each(['args', 'call', 'text'])('已收到 %s 后中断不重放', async (kind) => {
  let attempts = 0
  const runtime = new ProviderRuntime(
    {
      id: adapter.id,
      async *stream() {
        attempts++
        if (kind === 'args')
          yield {
            kind: 'tool-call-args-delta',
            callId: call.callId,
            toolName: call.toolName,
            delta: '{',
            partialJson: '{',
          }
        else if (kind === 'call') yield { kind: 'tool-call', call }
        else yield { kind: 'text-delta', text: '已开始' }
        throw new Error('HTTP 502')
      },
    },
    'test',
    registry(),
  )
  runtime.beginTurn({ message: '创建' })
  await runtime.prepareStep(planStep)
  const events = []
  for await (const event of runtime.streamStep()) events.push(event.kind)
  expect(events).toContain('error')
  expect(attempts).toBe(1)
})

it('重试额度跨步共享，新轮重置，重试前发出请求事件', async () => {
  let attempts = 0
  const runtime = new ProviderRuntime(
    {
      id: adapter.id,
      async *stream() {
        attempts++
        if (attempts !== 2 && attempts !== 5) throw new Error('HTTP 502')
        yield { kind: 'tool-call', call }
      },
    },
    'test',
    registry(),
  )
  async function step() {
    await runtime.prepareStep(planStep)
    const events = []
    for await (const event of runtime.streamStep()) events.push(event.kind)
    return events
  }
  runtime.beginTurn({ message: '创建' })
  expect(await step()).toContain('request')
  runtime.resume(call.callId, success(call))
  expect(await step()).toContain('error')
  expect(attempts).toBe(3)
  runtime.endTurn()
  runtime.beginTurn({ message: '继续' })
  expect(await step()).toContain('request')
  expect(attempts).toBe(5)
})
