/** ProviderRuntime:工具循环、resume 配对与多轮消息。 */

import { describe, expect, it } from 'vitest'
import type { AgentEvent, RuntimeDeps } from '../../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../../shared/tool-protocol'
import { ProviderRuntime } from '../runtime'
import { ProviderRequestError } from '../errors'
import type { ProviderAdapter, ProviderStreamRequest } from '../types'

const toolCall: ToolCall = {
  callId: 'call-1',
  toolName: 'create_elements',
  input: { elements: [] },
}

function success(): ToolExecutionResult {
  return {
    ok: true,
    toolName: 'create_elements',
    callId: 'call-1',
    affectedIds: ['e1'],
    transaction: {
      id: 'tx1',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-1',
      hlc: { physical: 1, counter: 1 },
      operations: [],
    },
    summary: '已创建 1 个元素',
  }
}

function fakeRegistry(): RuntimeDeps['registry'] {
  return {
    list: () => [],
    execute: async () => {
      throw new Error('不应由 provider 执行工具')
    },
    dryRun: async () => {
      throw new Error('不应由 provider dry-run')
    },
  }
}

class FakeAdapter implements ProviderAdapter {
  readonly id = 'openai-compatible' as const
  readonly requests: ProviderStreamRequest[] = []

  async *stream(request: ProviderStreamRequest) {
    this.requests.push(request)
    if (this.requests.length === 1) {
      yield { kind: 'text-delta' as const, text: '先创建。' }
      yield { kind: 'tool-call' as const, call: toolCall }
    } else {
      yield { kind: 'text-delta' as const, text: '创建完成。' }
    }
    yield { kind: 'done' as const }
  }
}

async function collectWithResume(runtime: ProviderRuntime, message: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  for await (const event of runtime.converse({ message })) {
    events.push(event)
    if (event.kind === 'tool-call') {
      runtime.resume(event.call.callId, success())
    }
  }
  return events
}

describe('ProviderRuntime', () => {
  it('执行 tool-call → resume → 下一轮 provider 请求', async () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const events = await collectWithResume(runtime, '创建元素')

    expect(adapter.requests).toHaveLength(2)
    expect(events.some((event) => event.kind === 'tool-call')).toBe(true)
    expect(events.at(-1)?.kind).toBe('turn-done')
    expect(
      adapter.requests[1]?.messages.some(
        (message) => message.role === 'tool' && message.toolCallId === 'call-1',
      ),
    ).toBe(true)
  })

  it('多轮对话把上一轮 assistant 消息带入下一次请求', async () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    await collectWithResume(runtime, '第一轮')
    await collectWithResume(runtime, '第二轮')

    expect(adapter.requests).toHaveLength(3)
    expect(
      adapter.requests[2]?.messages.some(
        (message) => message.role === 'assistant' && message.content.includes('创建完成'),
      ),
    ).toBe(true)
  })

  it('显式 history 会替换内部消息并进入 provider 请求', async () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    await collectWithResume(runtime, '当前轮')
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '带历史',
      history: [{ role: 'user', content: '上一轮' }],
    })) {
      events.push(event)
      if (event.kind === 'tool-call') runtime.resume(event.call.callId, success())
    }
    expect(adapter.requests.at(-1)?.messages[0]).toEqual({ role: 'user', content: '上一轮' })
  })

  it('把 context 作为 system 传给 adapter', async () => {
    let system: string | undefined
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        system = request.system
        yield { kind: 'text-delta' as const, text: '收到' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '看上下文',
      context: '这是画布上下文',
    })) {
      events.push(event)
    }
    expect(system).toBe('这是画布上下文')
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('updateContext 在工具结果后影响下一 step 的 system', async () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const stream = runtime.converse({
      message: '创建',
      context: '旧上下文',
    })
    const iterator = stream[Symbol.asyncIterator]()

    const events: AgentEvent[] = []
    while (true) {
      const next = await iterator.next()
      if (next.done) break
      events.push(next.value)
      if (next.value.kind === 'tool-call') {
        runtime.updateContext('新上下文')
        runtime.resume(next.value.call.callId, success())
      }
    }

    expect(adapter.requests[0]?.system).toBe('旧上下文')
    expect(adapter.requests[1]?.system).toBe('新上下文')
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('超 token 预算时压缩旧历史并发出 compaction 事件', async () => {
    let requestSystem: string | undefined
    let requestMessages = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        requestSystem = request.system
        requestMessages = request.messages.length
        yield { kind: 'text-delta' as const, text: '完成' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry(), {
      contextWindow: 300,
      outputTokens: 50,
    })
    const history = Array.from({ length: 20 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `旧消息 ${index} `.repeat(30),
    }))
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '当前问题',
      history,
      context: '当前画布',
    })) {
      events.push(event)
    }

    const compaction = events.find((event) => event.kind === 'compaction')
    expect(compaction?.kind).toBe('compaction')
    expect(requestMessages).toBe(1)
    expect(requestSystem).toContain('<conversation_summary>')
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('压缩后仍超预算时不调用 provider, 返回 context_budget_exceeded', async () => {
    let called = false
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        called = true
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry(), {
      contextWindow: 60,
      outputTokens: 30,
    })
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '当前问题',
      context: '上下文'.repeat(200),
    })) {
      events.push(event)
    }

    expect(called).toBe(false)
    const error = events.find((event) => event.kind === 'error')
    expect(error?.kind).toBe('error')
    if (error?.kind === 'error') expect(error.error.code).toBe('context_budget_exceeded')
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('发出 request trace: provider/model/tools/contextHash/预算', async () => {
    const adapter: ProviderAdapter = {
      id: 'anthropic',
      async *stream() {
        yield { kind: 'text-delta' as const, text: 'ok' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'claude-test', fakeRegistry(), {
      contextWindow: 10_000,
      outputTokens: 500,
    })
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: 'trace',
      context: 'system',
      contextHash: 'ctx-hash',
    })) {
      events.push(event)
    }

    const request = events.find((event) => event.kind === 'request')
    expect(request?.kind).toBe('request')
    if (request?.kind === 'request') {
      expect(request.provider).toBe('anthropic')
      expect(request.model).toBe('claude-test')
      expect(request.toolNames).toEqual([])
      expect(request.contextHash).toBe('ctx-hash')
      expect(request.contextWindow).toBe(10_000)
      expect(request.outputTokens).toBe(500)
      expect(request.estimatedTokens).toBeGreaterThan(0)
    }
  })

  it('启用 LLM summary 时用模型生成 checkpoint', async () => {
    const calls: string[] = []
    let actualSystem: string | undefined
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        const last = request.messages.at(-1)
        const isSummary =
          last?.role === 'user' &&
          last.content.includes('compaction engine for this Agentic Canvas')
        calls.push(isSummary ? 'summary' : 'actual')
        if (isSummary) {
          yield { kind: 'text-delta' as const, text: 'LLM CHECKPOINT SUMMARY' }
        } else {
          actualSystem = request.system
          yield { kind: 'text-delta' as const, text: '完成' }
        }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry(), {
      contextWindow: 300,
      outputTokens: 50,
      enableLlmSummary: true,
    })
    const history = Array.from({ length: 20 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `旧消息 ${index} `.repeat(30),
    }))
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '当前问题',
      history,
      context: '当前画布',
    })) {
      events.push(event)
    }

    expect(calls).toEqual(['summary', 'actual'])
    const compaction = events.find((event) => event.kind === 'compaction')
    expect(compaction?.kind).toBe('compaction')
    if (compaction?.kind === 'compaction') {
      expect(compaction.summary).toContain('LLM CHECKPOINT SUMMARY')
    }
    expect(actualSystem).toContain('LLM CHECKPOINT SUMMARY')
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('provider context overflow 时先压缩再重试', async () => {
    let calls = 0
    let secondMessages = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        calls += 1
        if (calls === 1) {
          throw new ProviderRequestError('HTTP 400', 400, 'context_length_exceeded')
        }
        secondMessages = request.messages.length
        yield { kind: 'text-delta' as const, text: '恢复完成' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '当前',
      history: [
        { role: 'user', content: '旧问题' },
        { role: 'assistant', content: '旧回答' },
      ],
    })) {
      events.push(event)
    }

    expect(calls).toBe(2)
    expect(secondMessages).toBe(1)
    expect(events.some((event) => event.kind === 'compaction')).toBe(true)
    expect(events.some((event) => event.kind === 'error')).toBe(false)
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('并发 turn 返回可读错误而非互相覆盖', async () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const first = runtime.converse({ message: '第一轮' })
    const iterator = first[Symbol.asyncIterator]()
    await iterator.next()

    const events: AgentEvent[] = []
    for await (const event of runtime.converse({ message: '第二轮' })) events.push(event)
    expect(events.some((event) => event.kind === 'error')).toBe(true)
    expect(events.at(-1)?.kind).toBe('turn-done')
    await iterator.return?.()
  })

  it('取消后把 AbortError 映射成 aborted, 不当成 provider_error', async () => {
    let sawAborted = false
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request: ProviderStreamRequest) {
        sawAborted = request.signal?.aborted === true
        if (sawAborted) {
          throw Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })
        }
        yield { kind: 'text-delta' as const, text: '不应到达' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry(), {
      contextWindow: 1000,
      outputTokens: 100,
    })
    const controller = new AbortController()
    runtime.setAbortSignal(controller.signal)
    controller.abort()

    const events: AgentEvent[] = []
    for await (const event of runtime.converse({ message: '你好', context: '画布' })) {
      events.push(event)
    }

    expect(sawAborted).toBe(true)
    const error = events.find((event) => event.kind === 'error')
    expect(error?.kind === 'error' ? error.error.code : undefined).toBe('aborted')
  })
})
