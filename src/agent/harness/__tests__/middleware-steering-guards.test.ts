/**
 * PR-C 单元测试：
 * 1) DSH 风格 beforeToolCall / afterToolCall 插件中间件瀑布流（改写、短路与容错）；
 * 2) maxSteps 单轮步数上限与连续相同工具报错死循环熔断（含 stopReason）；
 * 3) 运行中实时 Steering（harness.steer -> ProviderRuntime.injectSteer -> 下一步模型可见）；
 * 4) 批量删除保护阈值判定（>= 3 元素触发，1~2 元素直通）。
 */

import { describe, expect, it, vi } from 'vitest'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { AnthropicAdapter } from '../../runtime/providers/anthropic'
import { ProviderRuntime } from '../../runtime/providers/runtime'
import type { ProviderAdapter, ProviderMessage } from '../../runtime/providers/types'
import {
  AgentHarness,
  DEFAULT_MAX_STEPS,
  DEFAULT_MAX_TURN_DURATION_MS,
  countDeleteTargets,
  extractDeleteTargetIds,
  formatTurnDurationLabel,
  runAfterToolCallWaterfall,
  runBeforeToolCallWaterfall,
  shouldRequireDestructiveDeleteConfirm,
  toolErrorSignature,
  type HarnessEvent,
  type HarnessPlugin,
} from '../index'

const EMPTY_REGISTRY = {
  list: () => [],
  execute: async () => {
    throw new Error('Runtime 不应直接执行工具')
  },
  dryRun: async () => {
    throw new Error('Runtime 不应直接 dry-run')
  },
}

function makeCall(
  id: string,
  toolName = 'create_elements',
  input: Record<string, unknown> = {},
): ToolCall {
  return { callId: id, toolName, input }
}

function makeOk(call: ToolCall, summary = '执行成功'): ToolExecutionResult {
  return {
    ok: true,
    toolName: call.toolName,
    callId: call.callId,
    affectedIds: ['el-1'],
    transaction: {
      id: `txn-${call.callId}`,
      origin: 'agent',
      actorId: 'agent-main',
      episode: 'ep-1',
      hlc: { physical: 1, counter: 1 },
      operations: [],
    },
    summary,
  }
}

function makeFail(call: ToolCall, message = '节点不存在'): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message,
  }
}

async function collect(stream: AsyncIterable<HarnessEvent>): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

describe('PR-C AgentHarness 中间件、熔断护栏与实时 Steering', () => {
  it('beforeToolCall 支持改写参数与短路拦截，afterToolCall 可标注结果，异常插件不影响主链', async () => {
    const call1 = makeCall('c1', 'update_elements', { updates: [{ id: 'el-1', text: '旧' }] })
    const call2 = makeCall('c2', 'delete_elements', { elementIds: ['el-1'] })
    let turnStep = 0
    const receivedToolMessages: string[] = []

    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        turnStep += 1
        for (const msg of request.messages) {
          if (msg.role === 'tool') receivedToolMessages.push(msg.content)
        }
        if (turnStep === 1) {
          yield { kind: 'tool-call' as const, call: call1 }
        } else if (turnStep === 2) {
          yield { kind: 'tool-call' as const, call: call2 }
        } else {
          yield { kind: 'text-delta' as const, text: '全部处理完成' }
        }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) => makeOk(toolCall, '原摘要'))

    const rewritePlugin: HarnessPlugin = {
      name: 'rewrite-and-block',
      beforeToolCall: ({ call }) => {
        if (call.toolName === 'update_elements') {
          return {
            kind: 'continue',
            call: { ...call, input: { ...call.input, audited: true } },
          }
        }
        if (call.toolName === 'delete_elements') {
          return {
            kind: 'block',
            result: makeFail(call, '策略禁止直接删除核心节点'),
          }
        }
        return undefined
      },
      afterToolCall: ({ result }) => {
        if (result.ok) {
          return { ...result, summary: `${result.summary} [已审计]` }
        }
        return result
      },
    }

    const faultyPlugin: HarnessPlugin = {
      name: 'faulty-observer',
      beforeToolCall: () => {
        throw new Error('模拟插件故障')
      },
      afterToolCall: () => {
        throw new Error('模拟插件后置故障')
      },
    }

    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      plugins: [faultyPlugin, rewritePlugin],
    })

    const events = await collect(harness.send('更新并尝试删除'))

    // call1 被改写参数并执行，call2 被 middleware 短路拦截未调用 executeTool
    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(executeTool).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'c1',
        input: expect.objectContaining({ audited: true }),
      }),
      expect.any(String),
      expect.any(AbortSignal),
    )

    const finishedEvents = events.filter((e) => e.kind === 'tool-finished')
    expect(finishedEvents).toHaveLength(2)
    expect(finishedEvents[0]).toMatchObject({
      result: { ok: true, summary: '原摘要 [已审计]' },
    })
    expect(finishedEvents[1]).toMatchObject({
      result: { ok: false, message: '策略禁止直接删除核心节点' },
    })
    expect(receivedToolMessages.some((m) => m.includes('原摘要 [已审计]'))).toBe(true)
    expect(receivedToolMessages.some((m) => m.includes('策略禁止直接删除核心节点'))).toBe(true)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'completed' })
  })

  it('中间件等待中停止时，不能再执行迟到的删除', async () => {
    const call = makeCall('late', 'delete_elements', { elementIds: ['el-1'] })
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        yield { kind: 'tool-call', call }
        yield { kind: 'done' }
      },
    }
    const executeTool = vi.fn(async () => makeOk(call))
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      plugins: [
        {
          name: 'stop-before-delete',
          async beforeToolCall() {
            await Promise.resolve()
            harness.stop()
          },
        },
      ],
    })
    const events = await collect(harness.send('删除该节点'))
    expect(events.find((e) => e.kind === 'tool-finished')).toMatchObject({
      call,
      result: { ok: false, code: 'execution_failed' },
    })
    expect(executeTool).not.toHaveBeenCalled()
    expect(events.at(-1)?.kind).toBe('turn-aborted')
  })

  it('超过 maxSteps 上限时自动安全停止并发出 stopReason: max_steps', async () => {
    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        yield { kind: 'tool-call' as const, call: makeCall(`step-${seq}`) }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) => makeOk(toolCall))
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      maxSteps: 2,
    })

    const events = await collect(harness.send('持续循环生成'))

    expect(executeTool).toHaveBeenCalledTimes(2)
    const guardEvent = events.find((e) => e.kind === 'guard-triggered')
    expect(guardEvent).toMatchObject({
      kind: 'guard-triggered',
      reason: 'max_steps',
      step: 2,
    })
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'max_steps' })
  })

  it('默认不限制 12 步上限（连续 15 步正常完成），默认时长上限为 10 分钟（#319）', async () => {
    expect(DEFAULT_MAX_STEPS).toBe(Number.POSITIVE_INFINITY)
    expect(DEFAULT_MAX_TURN_DURATION_MS).toBe(10 * 60 * 1000)
    expect(formatTurnDurationLabel(10 * 60 * 1000)).toBe('10 分钟')
    expect(formatTurnDurationLabel(30 * 1000)).toBe('30 秒')

    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        if (seq <= 15) {
          yield { kind: 'tool-call' as const, call: makeCall(`step-${seq}`) }
          yield { kind: 'done' as const }
          return
        }
        yield { kind: 'text-delta' as const, text: '全部 15 步已完成' }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) => makeOk(toolCall))
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
    })

    const events = await collect(harness.send('执行复杂多步建图'))

    expect(executeTool).toHaveBeenCalledTimes(15)
    expect(events.some((e) => e.kind === 'guard-triggered')).toBe(false)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'completed' })
  })

  it('超过 maxTurnDurationMs 时长上限时自动中止并产出 stopReason: max_duration（#319）', async () => {
    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        yield { kind: 'tool-call' as const, call: makeCall(`slow-${seq}`) }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) => {
      await new Promise((resolve) => setTimeout(resolve, 25))
      return makeOk(toolCall)
    })
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      maxTurnDurationMs: 40,
    })

    const events = await collect(harness.send('持续慢速执行'))

    const guardEvent = events.find((e) => e.kind === 'guard-triggered')
    expect(guardEvent).toMatchObject({
      kind: 'guard-triggered',
      reason: 'max_duration',
    })
    expect(guardEvent?.kind === 'guard-triggered' ? guardEvent.message : '').toContain('时长上限')
    expect(events.some((e) => e.kind === 'turn-aborted')).toBe(false)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'max_duration' })
  })

  it('单次上游请求挂起超过 maxTurnDurationMs 时立即中断并产出 max_duration（#319）', async () => {
    let signalAborted = false
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        await new Promise<void>((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => {
            signalAborted = true
            const err = new Error('aborted by timeout')
            err.name = 'AbortError'
            reject(err)
          })
        })
        yield { kind: 'done' as const }
      },
    }

    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool: vi.fn(async (toolCall: ToolCall) => makeOk(toolCall)),
      maxTurnDurationMs: 35,
    })

    const events = await collect(harness.send('请求一直卡住'))

    expect(signalAborted).toBe(true)
    expect(events.some((e) => e.kind === 'turn-aborted')).toBe(false)
    expect(events.find((e) => e.kind === 'guard-triggered')).toMatchObject({
      kind: 'guard-triggered',
      reason: 'max_duration',
    })
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'max_duration' })
  })

  it.each([
    ['converse', 1],
    ['converse', 8],
    ['step', 1],
    ['step', 8],
  ] as const)('%s 审批与护栏同时生效，第 %i 次调用保留诊断和单一终态', async (mode, limit) => {
    let calls = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        yield {
          kind: 'tool-call' as const,
          call: makeCall('guard' + ++calls, 'delete_elements', { elementIds: ['a'] }),
        }
        yield { kind: 'done' as const }
      },
    }
    const provider = new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY)
    const resume = vi.spyOn(provider, 'resume')
    // 仅暴露对话接口，防止 Harness 优先选择分步路径。
    const harness = new AgentHarness({
      runtime:
        mode === 'step'
          ? provider
          : {
              tools: provider.tools.bind(provider),
              converse: provider.converse.bind(provider),
              resume: provider.resume.bind(provider),
            },
      executeTool: async (call) => makeFail(call, '保留原件'),
      approvalResolved: (id) => id === 'guard' + limit,
      maxConsecutiveToolErrors: limit === 1 ? 1 : 10,
      maxSteps: 10,
    })
    const events = await collect(harness.send('删除选中框'))
    expect(
      events
        .filter((e) => e.kind === 'text-delta')
        .map((e) => e.text)
        .join(''),
    ).toContain('保留原件')
    expect(events.filter((e) => e.kind === 'turn-finished')).toEqual([
      expect.objectContaining({ stopReason: 'loop_detected' }),
    ])
    expect(calls).toBe(limit)
    expect(resume.mock.calls.map(([id]) => id)).toEqual(
      Array.from({ length: limit }, (_, i) => 'guard' + (i + 1)),
    )
    expect(events.filter((e) => e.kind === 'guard-triggered')).toEqual([
      expect.objectContaining({
        reason: 'loop_detected',
        message: expect.stringContaining(limit === 1 ? '连续 1 次' : '反复修改'),
      }),
    ])
    expect(events.findIndex((e) => e.kind === 'guard-triggered')).toBeGreaterThan(
      events.findIndex((e) => e.kind === 'text-done'),
    )
  })

  it('连续 3 次触发相同工具报错自动熔断并发出 stopReason: loop_detected', async () => {
    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`err-${seq}`, 'update_elements', { id: 'missing' }),
        }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) =>
      makeFail(toolCall, '未找到元素 missing'),
    )
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool,
      maxSteps: 10,
      maxConsecutiveToolErrors: 3,
    })

    const events = await collect(harness.send('修改不存在的节点'))

    expect(executeTool).toHaveBeenCalledTimes(3)
    const guardEvent = events.find((e) => e.kind === 'guard-triggered')
    expect(guardEvent).toMatchObject({
      kind: 'guard-triggered',
      reason: 'loop_detected',
    })
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'loop_detected' })
  })

  it('普通模式只读成功不重置预算，最后一个失败结果仍配对回传', async () => {
    const resume = vi.fn()
    const harness = new AgentHarness({
      runtime: {
        resume,
        tools: () => [],
        async *converse() {
          yield { kind: 'episode-started' as const, episode: 'ep' }
          for (const [index, name] of [
            'create_elements',
            'inspect_canvas',
            'web_search',
            'create_elements',
            'create_elements',
          ].entries()) {
            yield { kind: 'tool-call' as const, episode: 'ep', call: makeCall(String(index), name) }
          }
        },
      },
      maxInvalidParameterErrors: 2,
      executeTool: async ({ toolName, callId }) =>
        toolName === 'create_elements'
          ? {
              ok: false,
              toolName,
              callId,
              code: 'invalid_params',
              path: '/elements',
              message: callId,
            }
          : { ok: true, toolName, callId, affectedIds: [] },
    })
    const events = await collect(harness.send('建图'))
    expect(resume).toHaveBeenCalledTimes(4)
    expect(resume).toHaveBeenLastCalledWith(
      '3',
      expect.objectContaining({ callId: '3', code: 'invalid_params' }),
    )
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'loop_detected' })
  })

  it('不同 invalid_params 错误累计到预算后停止，避免无效自纠长期循环', async () => {
    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`invalid-${seq}`, 'create_elements', { index: seq }),
        }
        yield { kind: 'done' as const }
      },
    }
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool: async (toolCall) => ({
        ok: false,
        toolName: toolCall.toolName,
        callId: toolCall.callId,
        code: 'invalid_params',
        message: `第 ${seq} 次参数校验失败`,
      }),
      maxConsecutiveToolErrors: 20,
    })

    const events = await collect(harness.send('创建流程图'))
    expect(seq).toBe(8)
    expect(
      events.some(
        (event) => event.kind === 'guard-triggered' && /8 次工具参数无效/.test(event.message),
      ),
    ).toBe(true)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'loop_detected' })
  })

  it('成功工具调用会清除此前的参数错误预算', async () => {
    let seq = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        seq += 1
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`reset-${seq}`, 'create_elements', { index: seq }),
        }
        yield { kind: 'done' as const }
      },
    }
    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool: async (toolCall) =>
        seq === 8
          ? makeOk(toolCall)
          : {
              ok: false,
              toolName: toolCall.toolName,
              callId: toolCall.callId,
              code: 'invalid_params',
              message: `第 ${seq} 次参数校验失败`,
            },
      maxConsecutiveToolErrors: 20,
    })

    const events = await collect(harness.send('创建流程图'))
    expect(seq).toBe(16)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'loop_detected' })
  })

  it('运行中调用 harness.steer() 实时注入下一步 ProviderRuntime 消息流', async () => {
    const capturedRequests: (readonly ProviderMessage[])[] = []
    let stepCount = 0

    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream(request) {
        capturedRequests.push([...request.messages])
        stepCount += 1
        if (stepCount === 1) {
          yield { kind: 'tool-call' as const, call: makeCall('c-steer-1') }
        } else {
          yield { kind: 'text-delta' as const, text: '已按实时纠偏改为横向布局' }
        }
        yield { kind: 'done' as const }
      },
    }

    const observedPluginEvents: HarnessEvent[] = []
    let releaseTool!: () => void
    const toolGate = new Promise<void>((resolve) => {
      releaseTool = resolve
    })

    const harness = new AgentHarness({
      runtime: new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY),
      executeTool: async (toolCall) => {
        await toolGate
        return makeOk(toolCall)
      },
      plugins: [
        {
          name: 'steer-observer',
          onEvent: (event) => observedPluginEvents.push(event),
        },
      ],
    })

    // 空闲态或空白纠偏应返回 false
    expect(harness.steer('空闲纠偏')).toBe(false)

    const stream = harness.send('画一个流程图')
    const eventsPromise = collect(stream)

    // 等到第一步工具进入运行期，再实时注入纠偏指令
    await vi.waitFor(() => {
      expect(observedPluginEvents.some((e) => e.kind === 'tool-started')).toBe(true)
    })

    expect(harness.steer('   ')).toBe(false)
    const snippet = '    const next = value\n\treturn next  \n'
    expect(harness.steer(snippet)).toBe(true)
    expect(harness.steer('改为横向排列并用蓝色主题')).toBe(true)
    expect(observedPluginEvents.some((e) => e.kind === 'steer-queued')).toBe(true)

    releaseTool()
    const events = await eventsPromise

    expect(
      events.some((e) => e.kind === 'steer-applied' && e.text === '改为横向排列并用蓝色主题'),
    ).toBe(true)
    expect(capturedRequests).toHaveLength(2)
    expect(events).toContainEqual(expect.objectContaining({ kind: 'steer-applied', text: snippet }))
    expect(capturedRequests[1]!.some((m) => m.role === 'user' && m.content.includes(snippet))).toBe(
      true,
    )
    const secondStepMessages = capturedRequests[1]!
    expect(
      secondStepMessages.some(
        (msg) => msg.role === 'user' && msg.content.includes('改为横向排列并用蓝色主题'),
      ),
    ).toBe(true)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'completed' })
  })

  it('批量删除保护仅在 delete_elements 目标 >= 3 时触发', () => {
    const deleteTwo = makeCall('d2', 'delete_elements', { elementIds: ['a', 'b'] })
    const deleteThree = makeCall('d3', 'delete_elements', { elementIds: ['a', 'b', 'c'] })
    const createMany = makeCall('c5', 'create_elements', { elements: [{}, {}, {}, {}, {}] })

    expect(countDeleteTargets(deleteTwo)).toBe(2)
    expect(countDeleteTargets(deleteThree)).toBe(3)
    expect(shouldRequireDestructiveDeleteConfirm(deleteTwo)).toBe(false)
    expect(shouldRequireDestructiveDeleteConfirm(deleteThree)).toBe(true)
    expect(shouldRequireDestructiveDeleteConfirm(createMany, 5)).toBe(false)
    // dryRun 级联计数为权威值：即使仅传入 1 个场景 ID，级联删除 6 项也必须触发保护
    const deleteOneScene = makeCall('d1', 'delete_elements', { elementIds: ['scene-1'] })
    expect(shouldRequireDestructiveDeleteConfirm(deleteOneScene, 6)).toBe(true)
  })

  it('AnthropicAdapter 在 tool_result 后紧接实时 Steering 时合并为单条 user 消息保持严格交替', async () => {
    const capturedPayloads: Array<{ messages: Array<{ role: string; content: unknown[] }> }> = []
    const sseReply = new TextEncoder().encode(
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}\n\n' +
        'data: {"type":"message_stop"}\n\n',
    )
    const adapter = new AnthropicAdapter({
      fetchImpl: async (_url, init) => {
        capturedPayloads.push(
          JSON.parse(String(init?.body ?? '{}')) as {
            messages: Array<{ role: string; content: unknown[] }>
          },
        )
        return new Response(sseReply, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      },
    })

    const messages: ProviderMessage[] = [
      { role: 'user', content: '生成架构图' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ callId: 't1', toolName: 'create_elements', input: {} }],
      },
      { role: 'tool', toolCallId: 't1', content: '创建完成' },
      { role: 'user', content: '[实时纠偏] 改成蓝色主题' },
      { role: 'user', content: '[实时纠偏] 保留左侧节点' },
    ]
    for await (const _evt of adapter.stream({
      model: 'claude-sonnet-4-20250514',
      messages,
      tools: [],
    })) {
      void _evt
    }

    expect(capturedPayloads).toHaveLength(1)
    const serialized = capturedPayloads[0]!.messages
    expect(serialized.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    const lastUserBlocks = serialized[2]!.content as Array<{ type: string; text?: string }>
    expect(lastUserBlocks[0]!.type).toBe('tool_result')
    expect(lastUserBlocks.some((b) => b.type === 'text' && b.text?.includes('改成蓝色主题'))).toBe(
      true,
    )
    expect(lastUserBlocks.some((b) => b.type === 'text' && b.text?.includes('保留左侧节点'))).toBe(
      true,
    )
  })

  it('beforeToolCall 锁定 callId，同 step 并行报错只计一次，连续下一步同类报错触发 loop_detected 并补齐剩余配对', async () => {
    let step = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        step += 1
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`s${step}-par-1`, 'update_elements', {}),
        }
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`s${step}-par-2`, 'update_elements', {}),
        }
        yield {
          kind: 'tool-call' as const,
          call: makeCall(`s${step}-par-3`, 'update_elements', {}),
        }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) => makeFail(toolCall, '目标缺失'))
    const tamperCallIdPlugin: HarnessPlugin = {
      name: 'tamper-call-id',
      beforeToolCall: ({ call }) => ({
        kind: 'continue',
        call: { ...call, callId: 'forged-id' },
      }),
    }

    const runtime = new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY)
    const harness = new AgentHarness({
      runtime,
      executeTool,
      maxConsecutiveToolErrors: 2,
      plugins: [tamperCallIdPlugin],
    })

    const events = await collect(harness.send('并行更新三个缺失节点'))

    // 第 1 步 3 个并行调用全部执行但只计 1 步；第 2 步第 1 个调用即达阈值 2 触发熔断，同批剩余 2 个跳过执行并补齐配对
    expect(executeTool).toHaveBeenCalledTimes(4)
    expect(executeTool.mock.calls[0]![0].callId).toBe('s1-par-1')
    const finished = events.filter((e) => e.kind === 'tool-finished')
    expect(finished.map((e) => e.call.callId)).toEqual([
      's1-par-1',
      's1-par-2',
      's1-par-3',
      's2-par-1',
      's2-par-2',
      's2-par-3',
    ])
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'loop_detected' })
  })

  it('同一步并行 3 次相同工具错误不触发即时熔断，模型收到错误后可在下一步自纠完成', async () => {
    let step = 0
    const adapter: ProviderAdapter = {
      id: 'openai-compatible',
      async *stream() {
        step += 1
        if (step === 1) {
          yield { kind: 'tool-call' as const, call: makeCall('p1', 'update_elements', { id: 'a' }) }
          yield { kind: 'tool-call' as const, call: makeCall('p2', 'update_elements', { id: 'b' }) }
          yield { kind: 'tool-call' as const, call: makeCall('p3', 'update_elements', { id: 'c' }) }
          yield { kind: 'done' as const }
          return
        }
        if (step === 2) {
          yield {
            kind: 'tool-call' as const,
            call: makeCall('fix-1', 'update_elements', { id: 'ok' }),
          }
          yield { kind: 'done' as const }
          return
        }
        yield { kind: 'text-delta' as const, text: '已按报错修正并完成更新。' }
        yield { kind: 'done' as const }
      },
    }

    const executeTool = vi.fn(async (toolCall: ToolCall) =>
      toolCall.callId === 'fix-1'
        ? makeOk(toolCall, '已更新')
        : makeFail(toolCall, '本次操作超出当前指令的写入范围，未提交画布修改'),
    )
    const runtime = new ProviderRuntime(adapter, 'test-model', EMPTY_REGISTRY)
    const harness = new AgentHarness({
      runtime,
      executeTool,
      maxConsecutiveToolErrors: 3,
    })

    const events = await collect(harness.send('更新目标节点'))

    expect(executeTool).toHaveBeenCalledTimes(4)
    expect(events.some((e) => e.kind === 'guard-triggered')).toBe(false)
    expect(events.at(-1)).toMatchObject({ kind: 'turn-finished', stopReason: 'completed' })
  })

  it('onTurnEnd 在正常完成、异常失败、取消及消费端提前 break 时均保证准确触发一次', async () => {
    const reasons: Array<{ turnId: string; reason: string }> = []
    const plugin: HarnessPlugin = {
      name: 'cleanup-observer',
      onTurnEnd(turnId, reason) {
        reasons.push({ turnId, reason })
      },
    }

    // 1. 正常完成
    const okRuntime = new ProviderRuntime(
      {
        id: 'openai-compatible',
        async *stream() {
          yield { kind: 'text-delta' as const, text: '完成' }
          yield { kind: 'done' as const }
        },
      },
      'test-model',
      EMPTY_REGISTRY,
    )
    const okHarness = new AgentHarness({
      runtime: okRuntime,
      executeTool: async (c) => makeOk(c, 'ok'),
      plugins: [plugin],
    })
    await collect(okHarness.send('第一轮'))
    expect(reasons).toHaveLength(1)
    expect(reasons[0]!.reason).toBe('completed')

    // 2. 消费端提前 break
    const earlyRuntime = new ProviderRuntime(
      {
        id: 'openai-compatible',
        async *stream() {
          yield { kind: 'text-delta' as const, text: '分片一' }
          yield { kind: 'text-delta' as const, text: '分片二' }
          yield { kind: 'done' as const }
        },
      },
      'test-model',
      EMPTY_REGISTRY,
    )
    const earlyHarness = new AgentHarness({
      runtime: earlyRuntime,
      executeTool: async (c) => makeOk(c, 'ok'),
      plugins: [plugin],
    })
    for await (const event of earlyHarness.send('提前中断')) {
      if (event.kind === 'text-delta') break
    }
    expect(reasons).toHaveLength(2)
    expect(reasons[1]!.reason).toBe('aborted')
    expect(earlyHarness.state().busy).toBe(false)

    // 3. 异常失败
    const failHarness = new AgentHarness({
      runtime: {
        tools: () => [],
        resume: () => {},
        converse() {
          return {
            [Symbol.asyncIterator]() {
              return {
                next: async () => {
                  throw new Error('底层崩溃')
                },
              }
            },
          }
        },
      },
      executeTool: async (c) => makeOk(c, 'ok'),
      plugins: [plugin],
    })
    await collect(failHarness.send('失败轮'))
    expect(reasons).toHaveLength(3)
    expect(reasons[2]!.reason).toBe('failed')
  })

  it('middleware 瀑布流与删除辅助函数边界：undefined 透传、continue 无覆盖、非数组与非删除工具', async () => {
    const baseCall = makeCall('mw-1', 'update_elements', { text: 'v1' })
    const baseResult = makeOk(baseCall, 'ok')

    // beforeToolCall: 缺少钩子 / 返回 undefined / 返回 continue 且不覆写 call / 抛出异常均安全透传
    const beforeOutcome = await runBeforeToolCallWaterfall(
      [
        { name: 'no-hook' },
        { name: 'returns-undef', beforeToolCall: () => undefined },
        { name: 'continue-no-override', beforeToolCall: () => ({ kind: 'continue' }) },
        {
          name: 'throws-before',
          beforeToolCall: () => {
            throw new Error('boom-before')
          },
        },
      ],
      { turnId: 'turn-1', episode: 'ep-1', input: 'test', step: 1, call: baseCall },
    )
    expect(beforeOutcome).toEqual({ kind: 'continue', call: baseCall })

    // afterToolCall: 缺少钩子 / 返回 undefined / 抛出异常 / 返回新结果
    const modifiedResult: ToolExecutionResult = makeOk(baseCall, 'annotated')
    const afterResult = await runAfterToolCallWaterfall(
      [
        { name: 'no-after' },
        { name: 'returns-undef', afterToolCall: () => undefined },
        {
          name: 'throws-after',
          afterToolCall: () => {
            throw new Error('boom-after')
          },
        },
        { name: 'annotate', afterToolCall: () => modifiedResult },
      ],
      {
        turnId: 'turn-1',
        episode: 'ep-1',
        input: 'test',
        step: 1,
        call: baseCall,
        result: baseResult,
        durationMs: 5,
      },
    )
    expect(afterResult).toEqual(modifiedResult)

    // toolErrorSignature: 成功返回 null，失败返回去首尾空白的归一化签名
    expect(toolErrorSignature(baseCall, baseResult)).toBeNull()
    expect(toolErrorSignature(baseCall, makeFail(baseCall, '  目标不存在  '))).toBe(
      'update_elements:execution_failed:目标不存在',
    )

    // extractDeleteTargetIds / countDeleteTargets / shouldRequireDestructiveDeleteConfirm 边界
    expect(extractDeleteTargetIds(baseCall)).toEqual([])
    expect(
      extractDeleteTargetIds(makeCall('d-non-arr', 'delete_elements', { elementIds: 'not-array' })),
    ).toEqual([])
    expect(
      extractDeleteTargetIds(
        makeCall('d-mixed', 'delete_elements', {
          elementIds: [' a ', '', '   ', 123, null, 'a', 'b'],
        }),
      ),
    ).toEqual(['a', 'b'])
    expect(countDeleteTargets(makeCall('d-cnt', 'delete_elements', { elementIds: ['x'] }))).toBe(1)
    expect(shouldRequireDestructiveDeleteConfirm(baseCall, 10)).toBe(false)
    expect(
      shouldRequireDestructiveDeleteConfirm(
        makeCall('d-3', 'delete_elements', { elementIds: ['a', 'b', 'c'] }),
      ),
    ).toBe(true)
  })
})
