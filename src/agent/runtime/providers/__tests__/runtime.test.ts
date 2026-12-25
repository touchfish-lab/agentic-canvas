/** ProviderRuntime:工具循环、resume 配对与多轮消息。 */

import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent, RuntimeDeps } from '../../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../../shared/tool-protocol'
import { planStep } from '../../step-planner'
import { LIVE_STEER_PREFIX, ProviderRuntime, RETRY_CONTINUE_CUE } from '../runtime'
import { OpenAICompatibleAdapter } from '../openai'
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

  it('上游 TimeoutError 或非本轮 signal 触发的 AbortError 归类为可重试 provider_error', async () => {
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      stream() {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: async () => {
                throw Object.assign(new Error('Upstream timed out'), { name: 'TimeoutError' })
              },
            }
          },
        }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const controller = new AbortController()
    runtime.setAbortSignal(controller.signal)

    const events: AgentEvent[] = []
    for await (const event of runtime.converse({ message: '你好' })) {
      events.push(event)
    }

    const error = events.find((event) => event.kind === 'error')
    expect(error?.kind).toBe('error')
    if (error?.kind === 'error') {
      expect(error.error.code).toBe('provider_error')
      expect(error.error.retryable).toBe(true)
    }
  })

  it('250ms 瞬态重试等待可被 AbortSignal 立即中断且不发起二次请求', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const controller = new AbortController()
      const adapter: ProviderAdapter = {
        id: 'openai-compatible',
        stream() {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: async () => {
                  calls += 1
                  throw new ProviderRequestError('HTTP 503', 503, 'service unavailable')
                },
              }
            },
          }
        },
      }
      const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
      runtime.setAbortSignal(controller.signal)
      runtime.beginTurn({ message: '测试瞬态中断' })
      await runtime.prepareStep(planStep)

      const eventsPromise = (async () => {
        const list = []
        for await (const event of runtime.streamStep()) list.push(event)
        return list
      })()

      // 让首轮 503 进入 250ms 等待后立刻在 10ms 处取消
      await vi.advanceTimersByTimeAsync(10)
      controller.abort()
      const events = await eventsPromise

      expect(calls).toBe(1)
      expect(events.some((e) => e.kind === 'error' && e.error.code === 'aborted')).toBe(true)
      runtime.endTurn()
    } finally {
      vi.useRealTimers()
    }
  })

  it('旧轮中止后新轮可接管 beginTurn，且旧轮延迟调用 endTurn(oldEpisode) 不影响新轮', () => {
    const adapter = new FakeAdapter()
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const oldController = new AbortController()
    runtime.setAbortSignal(oldController.signal)
    const oldEpisode = runtime.beginTurn({ message: '旧轮' })
    oldController.abort()

    const newController = new AbortController()
    runtime.setAbortSignal(newController.signal)
    const newEpisode = runtime.beginTurn({ message: '新轮' })
    expect(newEpisode).not.toBe(oldEpisode)

    // 旧轮迟到收尾：按身份校验被忽略，不能释放新轮 active，也不擦除新轮 signal
    runtime.endTurn(oldEpisode)
    runtime.clearAbortSignal(oldController.signal)
    expect(() => runtime.beginTurn({ message: '非法第三轮' })).toThrow('上一轮 Agent 仍在执行')

    runtime.endTurn(newEpisode)
    runtime.clearAbortSignal(newController.signal)
  })

  it('isRetry: true 避免重复追加 user，支持部分工具结果续跑与实时纠偏融合', async () => {
    const requests: ProviderStreamRequest[] = []
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        requests.push({ ...request, messages: [...request.messages] })
        yield { kind: 'text-delta' as const, text: '已续跑' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())

    // 1. 尾端是相同原 user：直接复用不重复
    for await (const _e of runtime.converse({
      message: '画流程图',
      isRetry: true,
      history: [{ role: 'user', content: '画流程图' }],
    })) {
      void _e
    }
    expect(requests[0]?.messages).toEqual([{ role: 'user', content: '画流程图' }])

    // 2. 已有部分工具结果：追加续跑提示，不重复原指令
    for await (const _e of runtime.converse({
      message: '画流程图',
      isRetry: true,
      history: [
        { role: 'user', content: '画流程图' },
        { role: 'assistant', content: '', toolCalls: [toolCall] },
        { role: 'tool', toolCallId: 'call-1', content: '已创建 1 个元素' },
      ],
    })) {
      void _e
    }
    expect(requests[1]?.messages.at(-1)).toEqual({ role: 'user', content: RETRY_CONTINUE_CUE })

    // 3. 尾端是实时纠偏：融合续跑提示而不重复原指令也不产生相邻 user
    for await (const _e of runtime.converse({
      message: '画流程图',
      isRetry: true,
      history: [
        { role: 'user', content: '画流程图' },
        { role: 'assistant', content: '', toolCalls: [toolCall] },
        { role: 'tool', toolCallId: 'call-1', content: '已创建 1 个元素' },
        { role: 'user', content: `${LIVE_STEER_PREFIX} 改成浅蓝配色` },
      ],
    })) {
      void _e
    }
    const thirdMessages = requests[2]?.messages ?? []
    expect(thirdMessages.filter((m) => m.role === 'user')).toHaveLength(2)
    expect(thirdMessages.at(-1)?.content).toContain('改成浅蓝配色')
    expect(thirdMessages.at(-1)?.content).toContain(RETRY_CONTINUE_CUE)
  })

  it('OpenAICompatibleAdapter 合并相邻 user 消息（含纯文本与图片块）防止严格交替 400', async () => {
    const payloads: Array<{ messages: Array<{ role: string; content: unknown }> }> = []
    const adapter = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        payloads.push(
          JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }> },
        )
        return new Response(
          'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          },
        )
      },
    })

    for await (const _e of adapter.stream({
      model: 'deepseek-reasoner',
      tools: [],
      messages: [
        { role: 'user', content: '原始指令' },
        {
          role: 'user',
          content: '[画布操作] 用户撤销了一次操作',
          images: [{ mediaType: 'image/png', data: 'AAAA' }],
        },
        { role: 'user', content: '[实时纠偏] 保留标题' },
      ],
    })) {
      void _e
    }

    expect(payloads).toHaveLength(1)
    expect(payloads[0]!.messages).toHaveLength(1)
    expect(payloads[0]!.messages[0]!.role).toBe('user')
    const blocks = payloads[0]!.messages[0]!.content as Array<{ type: string; text?: string }>
    expect(Array.isArray(blocks)).toBe(true)
    expect(blocks.some((b) => b.type === 'image_url')).toBe(true)
    expect(blocks.some((b) => b.type === 'text' && b.text?.includes('原始指令'))).toBe(true)
    expect(blocks.some((b) => b.type === 'text' && b.text?.includes('保留标题'))).toBe(true)
  })

  it('二次 overflow 丢弃旧历史降级时发出的 compaction 事件携带 durable: false', async () => {
    let calls = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        calls += 1
        if (calls <= 2) {
          throw new ProviderRequestError('HTTP 400', 400, 'context_length_exceeded')
        }
        yield { kind: 'text-delta' as const, text: '降级恢复成功' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())
    const events: AgentEvent[] = []
    for await (const event of runtime.converse({
      message: '当前任务',
      history: [
        { role: 'user', content: '旧问题' },
        { role: 'assistant', content: '旧回答' },
      ],
    })) {
      events.push(event)
    }

    const compactions = events.filter((e) => e.kind === 'compaction')
    expect(compactions.some((e) => e.kind === 'compaction' && e.durable === false)).toBe(true)
    expect(events.at(-1)?.kind).toBe('turn-done')
  })

  it('isRetry: true 面对历史中已完成的无关旧轮时绝不丢弃新指令', async () => {
    const requests: ProviderStreamRequest[] = []
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        requests.push({ ...request, messages: [...request.messages] })
        yield { kind: 'text-delta' as const, text: '已切换主题' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', fakeRegistry())

    for await (const _e of runtime.converse({
      message: 'switch to dark theme',
      isRetry: true,
      history: [
        { role: 'user', content: 'draw login flow' },
        { role: 'assistant', content: 'done' },
      ],
    })) {
      void _e
    }
    expect(requests[0]?.messages).toEqual([
      { role: 'user', content: 'draw login flow' },
      { role: 'assistant', content: 'done' },
      { role: 'user', content: 'switch to dark theme' },
    ])

    // 纯图片指令重试时正确复用带图片的原消息，不重复追加
    const image = { mediaType: 'image/png' as const, data: 'AAAA' }
    for await (const _e of runtime.converse({
      message: '',
      images: [image],
      isRetry: true,
      history: [
        { role: 'user', content: '', images: [image] },
        { role: 'assistant', content: '', toolCalls: [toolCall] },
        { role: 'tool', toolCallId: 'call-1', content: 'ok' },
      ],
    })) {
      void _e
    }
    expect(requests[1]?.messages.at(-1)).toEqual({ role: 'user', content: RETRY_CONTINUE_CUE })
  })

  it('旧轮中止被新轮接管后，延迟失败的旧轮正确归类为 aborted 且不篡改新轮状态（converse 与 streamStep）', async () => {
    // 1. converse 路径接管竞态
    let rejectTurn1!: (error: unknown) => void
    let callIndex = 0
    const converseAdapter: ProviderAdapter = {
      id: 'openai-compatible',
      stream() {
        callIndex += 1
        const current = callIndex
        if (current === 1) {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: () =>
                  new Promise((_, reject) => {
                    rejectTurn1 = reject
                  }),
              }
            },
          }
        }
        let done = false
        return {
          [Symbol.asyncIterator]() {
            return {
              next: async () => {
                if (done) return { value: undefined, done: true as const }
                done = true
                return {
                  value: { kind: 'text-delta' as const, text: '第二轮成功' },
                  done: false as const,
                }
              },
            }
          },
        }
      },
    }
    const converseRuntime = new ProviderRuntime(converseAdapter, 'test-model', fakeRegistry())
    const c1 = new AbortController()
    converseRuntime.setAbortSignal(c1.signal)
    const iter1 = converseRuntime.converse({ message: '第一轮' })[Symbol.asyncIterator]()
    await iter1.next() // episode-started
    await iter1.next() // request
    const turn1Pending = iter1.next() // 挂起在 adapter.stream()

    c1.abort()
    const c2 = new AbortController()
    converseRuntime.setAbortSignal(c2.signal)
    const turn2Events: AgentEvent[] = []
    for await (const evt of converseRuntime.converse({ message: '第二轮' })) {
      turn2Events.push(evt)
    }
    expect(turn2Events.some((e) => e.kind === 'text-delta' && e.text === '第二轮成功')).toBe(true)

    // 旧轮延迟抛出 AbortError：必须按捕获的 turnSignal 归类为 aborted，绝不误判为 provider_error
    rejectTurn1(new DOMException('aborted', 'AbortError'))
    const turn1Next = await turn1Pending
    expect(turn1Next.value).toMatchObject({
      kind: 'error',
      error: { code: 'aborted', retryable: false },
    })
    await iter1.next() // turn-done

    // 2. streamStep 路径接管竞态
    let rejectStep1!: (error: unknown) => void
    let stepCalls = 0
    const stepAdapter: ProviderAdapter = {
      id: 'openai-compatible',
      stream(request) {
        stepCalls += 1
        const current = stepCalls
        if (current === 1) {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: () =>
                  new Promise((_, reject) => {
                    rejectStep1 = reject
                  }),
              }
            },
          }
        }
        let emitted = false
        return {
          [Symbol.asyncIterator]() {
            return {
              next: async () => {
                if (!emitted) {
                  emitted = true
                  return {
                    value: {
                      kind: 'text-delta' as const,
                      text: `完成:${request.messages.at(-1)?.content ?? ''}`,
                    },
                    done: false as const,
                  }
                }
                return { value: undefined, done: true as const }
              },
            }
          },
        }
      },
    }
    const stepRuntime = new ProviderRuntime(stepAdapter, 'test-model', fakeRegistry())
    const sc1 = new AbortController()
    stepRuntime.setAbortSignal(sc1.signal)
    stepRuntime.beginTurn({ message: '旧步' })
    await stepRuntime.prepareStep(planStep)
    const stepIter1 = stepRuntime.streamStep()[Symbol.asyncIterator]()
    const step1Pending = stepIter1.next()

    // 中止旧轮并立刻由新轮接管
    sc1.abort()
    const sc2 = new AbortController()
    stepRuntime.setAbortSignal(sc2.signal)
    const ep2 = stepRuntime.beginTurn({ message: '新步' })
    await stepRuntime.prepareStep(planStep)

    // 旧轮延迟抛出 503 瞬态错误：不得触发旧轮重试或覆盖新轮 preparedStep
    rejectStep1(new ProviderRequestError('HTTP 503', 503, 'upstream unavailable'))
    const step1Result = await step1Pending
    expect(step1Result.value).toMatchObject({
      kind: 'error',
      error: { code: 'aborted', retryable: false },
    })

    const step2Events = []
    for await (const evt of stepRuntime.streamStep()) step2Events.push(evt)
    expect(step2Events.some((e) => e.kind === 'text-delta' && e.text === '完成:新步')).toBe(true)
    stepRuntime.endTurn(ep2)
  })
})
