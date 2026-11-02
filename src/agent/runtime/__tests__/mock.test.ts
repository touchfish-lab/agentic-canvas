import { describe, expect, it, vi } from 'vitest'
import type {
  AgentEvent,
  ConversationInput,
  MockScript,
  RuntimeDeps,
  ScriptedRuntime,
  ToolRegistryFacade,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolDefinition, ToolExecutionResult } from '../../../shared/tool-protocol'
import { createMockRuntimeProvider } from '../mock'

/** UUID v4 格式(规格:episode 为全局唯一字符串,UUID v4) */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** 示例工具定义:仅作为 registry.list() 的数据源 */
const sampleTools: readonly ToolDefinition[] = [
  {
    name: 'create_elements',
    description: '根据用户意图批量创建文本、图形或连线元素',
    inputSchema: { type: 'object', properties: { elements: { type: 'array' } } },
  },
]

/**
 * 最小工具门面:Mock Runtime 自身不执行工具(执行是调用方职责),
 * list 提供 tools() 数据源,execute/dryRun 不应被 Mock Runtime 触发。
 */
const registryFacade: ToolRegistryFacade = {
  list: () => sampleTools,
  execute: async () => {
    throw new Error('Mock Runtime 不应直接执行工具')
  },
  dryRun: async () => {
    throw new Error('Mock Runtime 不应直接 dry-run 工具')
  },
}

const deps: RuntimeDeps = { config: {}, registry: registryFacade }

/** 构造装载好脚本的 Mock Runtime(Mock provider 创建的即是 ScriptedRuntime) */
function makeRuntime(script: MockScript = []): ScriptedRuntime {
  const runtime = createMockRuntimeProvider().createRuntime(deps) as ScriptedRuntime
  runtime.load(script)
  return runtime
}

const callA: ToolCall = {
  callId: 'call-a',
  toolName: 'create_elements',
  input: { elements: [{ tempId: 'tmp-1', kind: 'text', text: '你好' }] },
}

const callB: ToolCall = {
  callId: 'call-b',
  toolName: 'create_elements',
  input: { elements: [{ tempId: 'tmp-2', kind: 'shape' }] },
}

/** 构造成功执行结果(面板/测试侧执行 registry 后的回传形态) */
function makeSuccess(call: ToolCall): ToolExecutionResult {
  return {
    ok: true,
    toolName: call.toolName,
    callId: call.callId,
    affectedIds: ['elem-1'],
    transaction: {
      id: `txn-${call.callId}`,
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-test',
      hlc: { physical: 1759800000000, counter: 1 },
      operations: [{ kind: 'create', element: { id: 'elem-1', type: 'text' } }],
    },
    summary: '已创建 1 个元素',
  }
}

/** 构造失败执行结果(工具校验层回传模型自纠的形态) */
function makeFailure(call: ToolCall): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'invalid_params',
    message: '第 1 个元素文本为空:请提供非空 text 字段',
    path: '/elements/0/text',
  }
}

/** 取事件流中首个 episode-started 的 episode(它必须是首事件) */
function episodeOf(events: readonly AgentEvent[]): string {
  const head = events[0]
  if (head.kind !== 'episode-started') throw new Error('首事件应为 episode-started')
  return head.episode
}

/**
 * 排空事件流:遇 tool-call 事件时以 results 指定的结果回传(默认成功),
 * 模拟「面板执行工具 → resume」的调用方职责。
 */
async function collect(
  runtime: ScriptedRuntime,
  input: ConversationInput,
  results: Record<string, ToolExecutionResult> = {},
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  for await (const event of runtime.converse(input)) {
    events.push(event)
    if (event.kind === 'tool-call') {
      runtime.resume(event.call.callId, results[event.call.callId] ?? makeSuccess(event.call))
    }
  }
  return events
}

/** 事件 kind 序列(便于断言顺序) */
const kindsOf = (events: readonly AgentEvent[]) => events.map((e) => e.kind)

describe('Mock Agent Runtime(M1 任务 3.2~3.3)', () => {
  it('say 步骤:text-delta 按序拼接等于完整文本,最后 text-done', async () => {
    const text = '这是一段用于验证流式分片的文本,长度明显超过单个分片。'
    const events = await collect(makeRuntime([{ kind: 'say', text }]), { message: '打个招呼' })

    const deltas = events.flatMap((e) => (e.kind === 'text-delta' ? [e.text] : []))
    expect(deltas.length).toBeGreaterThan(1) // 确有分片,而非一次性整段
    expect(deltas.join('')).toBe(text)

    const textDoneIndex = events.findIndex((e) => e.kind === 'text-done')
    expect(textDoneIndex).toBe(deltas.length + 1) // episode-started + N 个 delta 之后紧接 text-done
    expect(events.at(-1)?.kind).toBe('turn-done' as const)
  })

  it('分片不拆碎 surrogate pair:emoji 落在分片边界也不产生孤立代理项(I3)', async () => {
    // 7 个 ASCII + 1 个 emoji:按 UTF-16 code unit 切分会把 emoji 劈成两半
    const text = 'abcdefg😀hijklmnop'
    const events = await collect(makeRuntime([{ kind: 'say', text }]), { message: '发个表情' })
    const deltas = events.flatMap((e) => (e.kind === 'text-delta' ? [e.text] : []))

    const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    for (const delta of deltas) expect(delta).not.toMatch(LONE_SURROGATE)
    expect(deltas.join('')).toBe(text)
    expect(deltas[0]).toBe('abcdefg😀')
  })

  it('回放中途再次 load:进行中的流按旧脚本快照走完(I3)', async () => {
    const runtime = makeRuntime([
      { kind: 'call', call: callA },
      { kind: 'say', text: '旧脚本' },
    ])
    const iterator = runtime.converse({ message: '一轮' })[Symbol.asyncIterator]()
    await iterator.next()
    const emitted = await iterator.next()
    if (emitted.value?.kind !== 'tool-call') throw new Error('应为 tool-call')

    // 流挂起在 call 步骤时换脚本:进行中的流不应被新脚本打断
    runtime.load([{ kind: 'say', text: '新脚本' }])
    runtime.resume(callA.callId, makeSuccess(callA))

    const rest: AgentEvent[] = []
    for (;;) {
      const next = await iterator.next()
      if (next.done) break
      rest.push(next.value)
    }
    expect(kindsOf(rest)).toEqual(['text-delta', 'text-done', 'turn-done'])
    const first = rest[0]
    expect(first.kind === 'text-delta' ? first.text : null).toBe('旧脚本')
  })

  it('非安全上下文(无 crypto.randomUUID)时 episode 仍为 UUID v4 形状(I4)', async () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) })
    try {
      const events = await collect(makeRuntime([{ kind: 'say', text: '你好' }]), {
        message: '你好',
      })
      expect(episodeOf(events)).toMatch(UUID_V4)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('call 步骤:发出 tool-call 事件,且在 resume 前不产生后续事件', async () => {
    const runtime = makeRuntime([
      { kind: 'say', text: '先说一句' },
      { kind: 'call', call: callA },
      { kind: 'say', text: '执行完再说' },
    ])
    const stream = runtime.converse({ message: '请创建元素' })[Symbol.asyncIterator]()

    // 拉取到 tool-call 为止
    const before: AgentEvent[] = []
    let reached: AgentEvent | undefined
    while (reached === undefined) {
      const res = await stream.next()
      if (res.done) break
      before.push(res.value)
      if (res.value.kind === 'tool-call') reached = res.value
    }
    expect(reached).toBeDefined()
    expect(reached).toMatchObject({ kind: 'tool-call', call: callA })
    // 到达 tool-call 为止的事件按序排列(首事件 episode + 第一段 say + tool-call)
    expect(kindsOf(before)).toEqual(['episode-started', 'text-delta', 'text-done', 'tool-call'])

    // 未 resume 前,下一事件不得产生(工具执行是调用方职责,Runtime 必须阻塞等待)
    const nextEvent = stream.next()
    const winner = await Promise.race([
      nextEvent.then(() => 'resolved'),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 30)),
    ])
    expect(winner).toBe('timeout')

    // resume 成功结果后,后续 say 步骤继续
    runtime.resume(callA.callId, makeSuccess(callA))
    const after = await nextEvent
    expect(after.done).toBe(false)
    expect(after.value.kind).toBe('text-delta')
  })

  it('失败路径:resume 回传 ok:false 后脚本继续(模型自纠的 Mock 等价物)', async () => {
    const runtime = makeRuntime([
      { kind: 'call', call: callA },
      { kind: 'say', text: '收到失败结果后继续' },
    ])
    const events = await collect(
      runtime,
      { message: '请创建元素' },
      { 'call-a': makeFailure(callA) },
    )

    const callIndex = events.findIndex((e) => e.kind === 'tool-call')
    expect(callIndex).toBeGreaterThanOrEqual(0)
    const rest = kindsOf(events.slice(callIndex + 1))
    expect(rest).toContain('text-done')
    expect(rest.at(-1)).toBe('turn-done')
  })

  it('fail 步骤:发出携带 code/message/retryable 的错误事件,不终止回放', async () => {
    const events = await collect(
      makeRuntime([
        {
          kind: 'fail',
          error: { code: 'provider_error', message: '模拟供应商故障', retryable: true },
        },
        { kind: 'say', text: '兜底回复' },
      ]),
      { message: '触发故障' },
    )

    const errorEvent = events.find((e) => e.kind === 'error')
    expect(errorEvent).toMatchObject({
      kind: 'error',
      error: { code: 'provider_error', message: '模拟供应商故障', retryable: true },
    })
    expect(events.at(-1)?.kind).toBe('turn-done') // 错误后回放继续,仍以 turn-done 收尾
  })

  it('episode:converse 生成 UUID v4,同一轮多个 call 共享,下一轮换新', async () => {
    const runtime = makeRuntime([
      { kind: 'call', call: callA },
      { kind: 'call', call: callB },
    ])

    const first = await collect(runtime, { message: '第一轮指令' })
    const episode = episodeOf(first)
    expect(episode).toMatch(UUID_V4)

    // 同一轮指令的全部工具执行共享同一 episode(规格场景:episode 生成与共享)
    const toolCallEpisodes = first.flatMap((e) => (e.kind === 'tool-call' ? [e.episode] : []))
    expect(toolCallEpisodes).toEqual([episode, episode])

    // 用户发起下一条指令 → 新的 episode
    const second = await collect(runtime, { message: '第二轮指令' })
    expect(episodeOf(second)).toMatch(UUID_V4)
    expect(episodeOf(second)).not.toBe(episode)
  })

  it('混合序列:say → call → say 完整回放,事件顺序与脚本一致', async () => {
    const script: MockScript = [
      { kind: 'say', text: '我先创建元素' },
      { kind: 'call', call: callA },
      { kind: 'say', text: '创建完成' },
    ]
    const events = await collect(makeRuntime(script), { message: '批量创建' })

    // 两段 say 均短于分片粒度 → 各产生一个 text-delta
    expect(kindsOf(events)).toEqual([
      'episode-started',
      'text-delta',
      'text-done',
      'tool-call',
      'text-delta',
      'text-done',
      'turn-done',
    ])
    const text = events.flatMap((e) => (e.kind === 'text-delta' ? [e.text] : [])).join('')
    expect(text).toBe('我先创建元素创建完成')
  })

  it('未 load 脚本:立即 episode-started + turn-done(空脚本兜底)', async () => {
    const runtime = createMockRuntimeProvider().createRuntime(deps) as ScriptedRuntime
    const events = await collect(runtime, { message: '你好' })
    expect(kindsOf(events)).toEqual(['episode-started', 'turn-done'])
    expect(episodeOf(events)).toMatch(UUID_V4)
  })

  it('provider 形状:id 为 mock,tools() 透传 registry.list()', () => {
    const provider = createMockRuntimeProvider()
    expect(provider.id).toBe('mock')

    const runtime = provider.createRuntime({
      config: { model: 'mock-model' },
      registry: registryFacade,
    })
    expect(runtime.tools()).toEqual(sampleTools)
  })
})

describe('并发 converse 与 resume 配对(审查 C1/I1 整改)', () => {
  /**
   * 把流推进到 tool-call 事件,并已发起后续 next(流停在等待点)。
   * 返回的 suspended 是那次未完成的 next:每个 Promise 只 await 一次
   * (重复 await 同一 Promise 只会拿到缓存结果,不能当作「取下一个事件」)。
   */
  async function advanceToCall(
    runtime: ScriptedRuntime,
    input: ConversationInput,
  ): Promise<{
    call: ToolCall
    iterator: AsyncIterator<AgentEvent>
    suspended: Promise<IteratorResult<AgentEvent>>
  }> {
    const iterator = runtime.converse(input)[Symbol.asyncIterator]()
    const started = await iterator.next()
    if (started.value?.kind !== 'episode-started') throw new Error('首事件应为 episode-started')
    const emitted = await iterator.next()
    if (emitted.value?.kind !== 'tool-call') throw new Error('第二事件应为 tool-call')
    const event = emitted.value
    if (event.kind !== 'tool-call') throw new Error('unreachable')
    const suspended = iterator.next() // 发起推进:流进入 waitForResume 挂起
    return { call: event.call, iterator, suspended }
  }

  it('两条流并发重叠在同一 call 步骤:逐次 resume 各自放行,无流挂起', async () => {
    const runtime = makeRuntime([
      { kind: 'call', call: callA },
      { kind: 'say', text: '完' },
    ])
    // 两条流先后发起,重叠停在同一个 call 步骤(面板「上一轮未结束用户又发一条」场景)
    const first = await advanceToCall(runtime, { message: '第一轮' })
    const second = await advanceToCall(runtime, { message: '第二轮' })
    expect(first.call.callId).toBe(callA.callId)
    expect(second.call.callId).toBe(callA.callId)

    // 各回传一次:旧实现下第二条流的挂起点被覆写,永久挂起;修复后各自放行
    runtime.resume(callA.callId, makeSuccess(callA))
    runtime.resume(callA.callId, makeSuccess(callA))
    const [r1, r2] = await Promise.all([first.suspended, second.suspended])
    expect(r1.value?.kind).toBe('text-delta')
    expect(r2.value?.kind).toBe('text-delta')
    // say '完' 之后:text-done → turn-done
    expect((await first.iterator.next()).value?.kind).toBe('text-done')
    expect((await first.iterator.next()).value?.kind).toBe('turn-done')
    expect((await second.iterator.next()).value?.kind).toBe('text-done')
    expect((await second.iterator.next()).value?.kind).toBe('turn-done')
  })

  it('流结束后迟到的重复回传:fast-fail 抛错,不滞留缓冲污染下一轮', async () => {
    const runtime = makeRuntime([
      { kind: 'call', call: callA },
      { kind: 'call', call: callB },
    ])
    await collect(runtime, { message: '第一轮' })

    // turn-done 之后同一 callId 再回传:必须抛错,而不是静默入缓冲
    expect(() => runtime.resume(callA.callId, makeSuccess(callA))).toThrow(/call-a/)

    // 第二轮同 callId 的 call 步骤必须正常等待本轮回传,不被陈旧缓冲直接放行
    const second = await advanceToCall(runtime, { message: '第二轮' })
    const winner = await Promise.race([
      second.suspended.then(() => 'resolved' as const),
      new Promise((resolve) => setTimeout(() => resolve('timeout' as const), 30)),
    ])
    expect(winner).toBe('timeout')
    runtime.resume(second.call.callId, makeSuccess(second.call))
    // 第二轮脚本还有 callB 步骤:回传后直接发出第二个 tool-call(旧缓冲未污染本轮配对)
    const followUp = await second.suspended
    expect(followUp.value?.kind).toBe('tool-call')
    if (followUp.value?.kind === 'tool-call') {
      runtime.resume(followUp.value.call.callId, makeSuccess(followUp.value.call))
    }
    expect((await second.iterator.next()).value?.kind).toBe('turn-done')
  })

  it('resume 从未发出过的 callId:直接抛错,不静默缓冲', () => {
    const runtime = makeRuntime([])
    expect(() => runtime.resume('no-such-call', makeSuccess(callA))).toThrow(/no-such-call/)
  })

  it('同一 callId 重复回传:第二次抛错(每 callId 只接受一次回传)', async () => {
    const runtime = makeRuntime([{ kind: 'call', call: callA }])
    const iterator = runtime.converse({ message: '一轮' })[Symbol.asyncIterator]()
    await iterator.next()
    const emitted = await iterator.next()
    if (emitted.value?.kind !== 'tool-call') throw new Error('应为 tool-call')

    // 回传先于等待点到达:入缓冲,等待点消费
    runtime.resume(callA.callId, makeSuccess(callA))
    // 同 callId 第二次:配对错误,抛错
    expect(() => runtime.resume(callA.callId, makeSuccess(callA))).toThrow(/call-a/)
    expect((await iterator.next()).value?.kind).toBe('turn-done')
  })

  it('回放中途再次 load:进行中的流按旧脚本走完(拷贝快照承诺)', async () => {
    const runtime = makeRuntime([
      { kind: 'say', text: '旧脚本' },
      { kind: 'call', call: callA },
      { kind: 'say', text: '继续旧脚本' },
    ])
    const events: AgentEvent[] = []
    const draining = (async () => {
      for await (const event of runtime.converse({ message: '开始' })) {
        events.push(event)
        if (event.kind === 'tool-call') {
          runtime.resume(event.call.callId, makeSuccess(event.call))
        }
      }
    })()

    // 流已开始:换成完全不同的短脚本,进行中的流不应受影响
    runtime.load([{ kind: 'say', text: '新脚本' }])
    await draining

    expect(kindsOf(events)).toEqual([
      'episode-started',
      'text-delta',
      'text-done',
      'tool-call',
      'text-delta',
      'text-done',
      'turn-done',
    ])
    expect(events.some((e) => e.kind === 'tool-call')).toBe(true) // 旧脚本 call 步骤仍执行
  })
})
