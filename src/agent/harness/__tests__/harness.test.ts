/** AgentHarness 第一版:M2 任务 1.1~1.4 的 headless 行为测试。 */

import { describe, expect, it, vi } from 'vitest'
import type { MockScript, ScriptedRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { createMockRuntimeProvider } from '../../runtime'
import { ProviderRuntime } from '../../runtime/providers/runtime'
import type { ProviderAdapter } from '../../runtime/providers/types'
import { AgentHarness } from '../harness'
import type { AgentHarnessDeps, HarnessEvent } from '../types'

const call: ToolCall = {
  callId: 'call-harness-1',
  toolName: 'create_elements',
  input: { elements: [{ kind: 'text', tempId: 'tmp-1', text: '你好' }] },
}

function success(call: ToolCall): ToolExecutionResult {
  return {
    ok: true,
    toolName: call.toolName,
    callId: call.callId,
    affectedIds: ['elem-1'],
    transaction: {
      id: 'txn-1',
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-test',
      hlc: { physical: 1, counter: 1 },
      operations: [],
    },
    summary: '已创建 1 个元素',
  }
}

async function collect(stream: AsyncIterable<HarnessEvent>): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

function createRuntime(script: MockScript): ScriptedRuntime {
  const runtime = createMockRuntimeProvider().createRuntime({
    config: {},
    registry: {
      list: () => [],
      execute: async () => {
        throw new Error('Runtime 不应直接执行工具')
      },
      dryRun: async () => {
        throw new Error('Runtime 不应直接 dry-run')
      },
    },
  }) as ScriptedRuntime
  runtime.load(script)
  return runtime
}

describe('AgentHarness', () => {
  it('steppable Runtime 由 Harness 驱动 prepare → stream → tool → resume', async () => {
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        if (request.messages.some((message) => message.role === 'tool')) {
          yield { kind: 'text-delta' as const, text: '工具完成' }
        } else {
          yield { kind: 'tool-call' as const, call }
        }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', {
      list: () => [],
      execute: async () => {
        throw new Error('no')
      },
      dryRun: async () => {
        throw new Error('no')
      },
    })
    const harness = new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
    })

    const events = await collect(harness.send('创建'))

    expect(events.some((event) => event.kind === 'episode-started')).toBe(true)
    const toolFinished = events.find((event) => event.kind === 'tool-finished')
    expect(toolFinished).toMatchObject({ kind: 'tool-finished', step: 1 })
    if (toolFinished?.kind === 'tool-finished') {
      expect(toolFinished.durationMs).toBeGreaterThanOrEqual(0)
    }
    expect(events.some((event) => event.kind === 'tool-started')).toBe(true)
    expect(events.some((event) => event.kind === 'tool-finished')).toBe(true)
    expect(events.some((event) => event.kind === 'request')).toBe(true)
    expect(events.at(-1)?.kind).toBe('turn-finished')
  })

  it('guardToolCall 拒绝时直接返回失败结果,不调用 executeTool', async () => {
    const runtime = createRuntime([
      { kind: 'call', call },
      { kind: 'say', text: '收到,改用 create_scene' },
    ])
    const executeTool = vi.fn(async (toolCall: ToolCall) => success(toolCall))
    const guardToolCall = vi.fn(() => ({
      ok: false as const,
      code: 'invalid_params' as const,
      message: '结构化请求请用 create_scene',
    }))
    const harness = new AgentHarness({ runtime, executeTool, guardToolCall })

    const events = await collect(harness.send('做一个时间线'))
    expect(guardToolCall).toHaveBeenCalledWith(call, '做一个时间线', 0)
    expect(executeTool).not.toHaveBeenCalled()
    const finished = events.find((event) => event.kind === 'tool-finished')
    expect(finished).toMatchObject({
      kind: 'tool-finished',
      result: { ok: false, message: '结构化请求请用 create_scene' },
    })
    expect(events.at(-1)?.kind).toBe('turn-finished')
  })

  it('initialLastInput 让刷新后的 retry 仍然可用且不重复用户消息', async () => {
    const runtime = createRuntime([{ kind: 'say', text: '重试成功' }])
    const executeTool = vi.fn(async (toolCall: ToolCall) => success(toolCall))
    const harness = new AgentHarness({
      runtime,
      executeTool,
      initialLastInput: { text: '画一张海报' },
    })
    expect(harness.canRetry()).toBe(true)
    const stream = harness.retry()
    expect(stream).not.toBeNull()
    const events = await collect(stream!)
    expect(events[0]).toMatchObject({
      kind: 'turn-started',
      input: '画一张海报',
      retry: true,
    })
    expect(events.at(-1)?.kind).toBe('turn-finished')
  })

  it('构造时把 StepPlanner 注入支持它的 Runtime', () => {
    const setStepPlanner = vi.fn()
    const customPlanner = vi.fn()
    const runtime = {
      id: 'mock' as const,
      setStepPlanner,
      tools: () => [],
      resume: () => undefined,
      async *converse() {
        yield { kind: 'turn-done' as const }
      },
    }

    new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
      stepPlanner: customPlanner,
    })

    expect(setStepPlanner).toHaveBeenCalledTimes(1)
    expect(setStepPlanner.mock.calls[0]?.[0]).toBe(customPlanner)
  })

  it('消费文本与工具循环,并把记录写入 loop memory', async () => {
    const runtime = createRuntime([
      { kind: 'say', text: '开始创建。' },
      { kind: 'call', call },
      { kind: 'say', text: '创建完成。' },
    ])
    const executeTool = vi.fn(async (toolCall: ToolCall) => success(toolCall))
    const harness = new AgentHarness({ runtime, executeTool })

    const events = await collect(harness.send('创建文本'))

    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(events.map((event) => event.kind)).toEqual(
      expect.arrayContaining([
        'turn-started',
        'text-delta',
        'tool-started',
        'tool-finished',
        'turn-finished',
      ]),
    )
    expect(events.some((event) => event.kind === 'tool-finished' && event.result.ok)).toBe(true)
    expect(events.at(-1)?.kind).toBe('turn-finished')
    expect(harness.state().busy).toBe(false)
  })

  it('工具桥接异常被规范化为失败结果,流不悬挂', async () => {
    const runtime = createRuntime([{ kind: 'call', call }])
    const executeTool = vi.fn(async () => {
      throw new Error('网络中断')
    })
    const harness = new AgentHarness({ runtime, executeTool })

    const events = await collect(harness.send('创建文本'))
    const finished = events.find((event) => event.kind === 'tool-finished')

    expect(finished?.kind).toBe('tool-finished')
    if (finished?.kind === 'tool-finished') {
      expect(finished.result.ok).toBe(false)
      expect(finished.result.ok === false && finished.result.message).toContain('网络中断')
    }
    expect(events.at(-1)?.kind).toBe('turn-finished')
  })

  it('stop 后不再 resume 未完成工具,并发出 turn-aborted', async () => {
    const runtime = createRuntime([{ kind: 'call', call }])
    const resumeSpy = vi.spyOn(runtime, 'resume')
    let release: (result: ToolExecutionResult) => void = () => undefined
    const pending = new Promise<ToolExecutionResult>((resolve) => {
      release = resolve
    })
    const harness = new AgentHarness({
      runtime,
      executeTool: async () => pending,
    })

    const events: HarnessEvent[] = []
    const consuming = (async () => {
      for await (const event of harness.send('创建文本')) {
        events.push(event)
        if (event.kind === 'tool-started') {
          harness.stop()
          release(success(call))
        }
      }
    })()

    await consuming
    expect(events.some((event) => event.kind === 'turn-aborted')).toBe(true)
    expect(events.some((event) => event.kind === 'turn-finished')).toBe(false)
    expect(resumeSpy).not.toHaveBeenCalled()
    expect(harness.state().busy).toBe(false)
  })

  it('retry 复用上一轮用户输入, 创建新的 turn', async () => {
    const runtime = createRuntime([
      { kind: 'fail', error: { code: 'provider_error', message: '模拟失败', retryable: true } },
    ])
    const started: Array<{ input: string; retry: boolean }> = []
    const harness = new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
      plugins: [
        {
          name: 'turn-recorder',
          onEvent: (event) => {
            if (event.kind === 'turn-started') {
              started.push({ input: event.input, retry: event.retry === true })
            }
          },
        },
      ],
    })

    await collect(harness.send('重试我'))
    const retryStream = harness.retry()
    expect(retryStream).not.toBeNull()
    await collect(retryStream!)

    // 输入相同,但重试轮必须带标记,消费方据此不再记一条用户消息
    expect(started).toEqual([
      { input: '重试我', retry: false },
      { input: '重试我', retry: true },
    ])
  })

  it('plugin 通过 onEvent 观察完整事件流', async () => {
    const runtime = createRuntime([{ kind: 'say', text: '插件观察' }])
    const seen: string[] = []
    const harness = new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
      plugins: [
        {
          name: 'test-recorder',
          onEvent: (event) => seen.push(event.kind),
        },
      ],
    })

    await collect(harness.send('你好'))

    expect(seen).toEqual(
      expect.arrayContaining(['turn-started', 'text-delta', 'text-done', 'turn-finished']),
    )
  })

  it('plugin 抛异常不会打断 turn', async () => {
    const runtime = createRuntime([{ kind: 'say', text: '仍然完成' }])
    const harness = new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
      plugins: [
        {
          name: 'broken-telemetry',
          onEvent: () => {
            throw new Error('插件故障')
          },
        },
      ],
    })

    const events = await collect(harness.send('你好'))
    expect(events.at(-1)?.kind).toBe('turn-finished')
    expect(events.some((event) => event.kind === 'turn-failed')).toBe(false)
  })

  it('tool-started 被取消后不再执行工具,并补齐失败结果', async () => {
    const runtime = createRuntime([{ kind: 'call', call }])
    const execute = vi.fn(async (toolCall: ToolCall) => success(toolCall))
    const harness: AgentHarness = new AgentHarness({
      runtime,
      executeTool: execute,
      // 模拟「工具刚开始、还没执行」时用户点了停止/切了画布
      plugins: [
        {
          name: 'stop-on-tool-started',
          onEvent: (event) => {
            if (event.kind === 'tool-started') harness?.stop()
          },
        },
      ],
    })

    const events = await collect(harness.send('建个东西'))

    expect(execute).not.toHaveBeenCalled()
    expect(events.some((event) => event.kind === 'turn-aborted')).toBe(true)
    const finished = events.find((event) => event.kind === 'tool-finished')
    expect(finished).toBeDefined()
    expect(finished?.kind === 'tool-finished' && finished.result.ok).toBe(false)
    // 取消后不得 resume,也就不应该再出现新的请求
    expect(events.some((event) => event.kind === 'turn-finished')).toBe(false)
  })

  it('同一实例不允许并发 turn', async () => {
    const runtime = createRuntime([{ kind: 'say', text: '慢回复' }])
    const harness = new AgentHarness({
      runtime,
      executeTool: async () => success(call),
    })
    const first = harness.send('第一条')
    const iterator = first[Symbol.asyncIterator]()
    await iterator.next() // turn-started 后仍处于 busy

    // 守卫在调用 send() 时就生效,而不是等到首次 next()
    expect(() => harness.send('第二条')).toThrow('不能并发')
    harness.stop()
    await iterator.return?.()
  })

  it('stop() 把 abort 信号注入 runtime', async () => {
    let received: AbortSignal | undefined
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const runtime = {
      id: 'test-runtime',
      model: 'test-model',
      tools: () => [],
      setAbortSignal: (signal: AbortSignal | undefined) => {
        received = signal
      },
      async *converse() {
        await gate
        yield { kind: 'turn-finished' as const }
      },
    } as unknown as AgentHarnessDeps['runtime']
    const harness = new AgentHarness({ runtime, executeTool: async () => success(call) })

    const stream = harness.send('开始')
    expect(received?.aborted).toBe(false)
    harness.stop()
    expect(received?.aborted).toBe(true)

    release()
    await collect(stream).catch(() => [])
  })

  it('缺少 @ 引用预检报错标记为 retryable: false 且保留之前的 lastInput', async () => {
    const runtime = createRuntime([{ kind: 'say', text: '不应执行' }])
    const harness = new AgentHarness({
      runtime,
      executeTool: async (toolCall) => success(toolCall),
      initialLastInput: { text: '只改这个节点' },
    })

    const retryStream = harness.retry()
    expect(retryStream).not.toBeNull()
    const events = await collect(retryStream!)
    expect(events.at(-1)).toMatchObject({
      kind: 'turn-failed',
      retryable: false,
      message: expect.stringContaining('缺少引用记录'),
    })
    expect(harness.canRetry()).toBe(true)
  })

  it('clearAbortSignal 按身份清理，旧轮收尾不抹除后续新轮注入的取消信号', async () => {
    const signals: Array<AbortSignal | undefined> = []
    const cleared: Array<AbortSignal | undefined> = []
    const runtime = {
      tools: () => [],
      resume: () => {},
      setAbortSignal: (signal: AbortSignal | undefined) => {
        signals.push(signal)
      },
      clearAbortSignal: (signal: AbortSignal | undefined) => {
        cleared.push(signal)
      },
      async *converse() {
        yield { kind: 'turn-done' as const }
      },
    } as unknown as AgentHarnessDeps['runtime']
    const harness = new AgentHarness({ runtime, executeTool: async (c) => success(c) })

    await collect(harness.send('第一轮'))
    expect(signals).toHaveLength(1)
    expect(cleared).toHaveLength(1)
    expect(cleared[0]).toBe(signals[0])
  })

  it('harness.retry() 向 ProviderRuntime 透传 isRetry: true，不向模型重复追加 user 消息', async () => {
    const receivedMessages: Array<readonly { role: string; content: string }[]> = []
    let attempt = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        attempt += 1
        receivedMessages.push(request.messages.map((m) => ({ role: m.role, content: m.content })))
        if (attempt === 1) {
          throw new Error('首轮网络抖动')
        }
        yield { kind: 'text-delta' as const, text: '重试完成' }
        yield { kind: 'done' as const }
      },
    }
    const runtime = new ProviderRuntime(adapter, 'test-model', {
      list: () => [],
      execute: async () => {
        throw new Error('no')
      },
      dryRun: async () => {
        throw new Error('no')
      },
    })
    const harness = new AgentHarness({
      runtime,
      executeTool: async (c) => success(c),
      history: () => [{ role: 'user', content: '画一个架构图' }],
      writeMode: 'ask',
    })

    const firstEvents = await collect(harness.send('画一个架构图'))
    expect(firstEvents[0]).toMatchObject({ kind: 'turn-started', writeMode: 'ask' })
    const retryStream = harness.retry()
    expect(retryStream).not.toBeNull()
    const retryEvents = await collect(retryStream!)
    expect(retryEvents[0]).toMatchObject({ kind: 'turn-started', retry: true, writeMode: 'ask' })
    expect(receivedMessages[1]).toEqual([{ role: 'user', content: '画一个架构图' }])
  })
})
