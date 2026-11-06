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
