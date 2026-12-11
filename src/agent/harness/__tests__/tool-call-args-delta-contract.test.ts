/**
 * `tool-call-args-delta` 共享契约测试（#206 / #201 前置）：
 * 1. 验证 `tool-call-args-delta` 到达期间不触发 `tool-started`、`executeTool`、
 *    `CanvasStore` 写入与 `AgentSession` 的工具记录写入；
 * 2. 验证 `callId` 稳定、`delta` 非空、`partialJson` 拼接等价与 `episode` 一致；
 * 3. 验证不含 `tool-call-args-delta` 分支的旧 `switch` 消费方安全忽略该事件不抛错。
 */

import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentRuntime } from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { createCanvasStore } from '../../../canvas'
import { AgentSession, SessionRecorder } from '../../session'
import { AgentHarness } from '../harness'
import type { HarnessEvent } from '../types'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.get(key) ?? null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
  }
}

describe('tool-call-args-delta 共享事件契约', () => {
  it('在完整 tool-call 到达前不触发工具执行、不写 CanvasStore 且不写 AgentSession 工具记录', async () => {
    const store = createCanvasStore()
    const session = new AgentSession('canvas-contract-test', createMemoryStorage())
    const recorder = new SessionRecorder(session)

    const episode = 'ep-contract-1'
    const call: ToolCall = {
      callId: 'call-contract-1',
      toolName: 'create_elements',
      input: {
        elements: [{ kind: 'text', tempId: 'tmp-1', text: '契约校验', x: 100, y: 120 }],
      },
    }
    const serialized = JSON.stringify(call.input)
    const splitAt = Math.floor(serialized.length / 2)
    const chunks = [serialized.slice(0, splitAt), serialized.slice(splitAt)]

    const emittedDeltas: Extract<AgentEvent, { kind: 'tool-call-args-delta' }>[] = []
    const harnessEvents: HarnessEvent[] = []

    const executeTool = vi.fn(async (toolCall: ToolCall): Promise<ToolExecutionResult> => ({
      ok: true,
      toolName: toolCall.toolName,
      callId: toolCall.callId,
      affectedIds: ['el-created-1'],
      transaction: {
        id: 'txn-contract-1',
        origin: 'agent',
        actorId: 'agent-main',
        episode,
        hlc: { physical: 1, counter: 1 },
        operations: [],
      },
      summary: '已创建 1 个元素',
    }))

    let releaseToolCall!: () => void
    const toolCallGate = new Promise<void>((resolve) => {
      releaseToolCall = resolve
    })
    let notifyDeltasDone!: () => void
    const deltasDone = new Promise<void>((resolve) => {
      notifyDeltasDone = resolve
    })

    const runtime: AgentRuntime = {
      async *converse() {
        yield { kind: 'episode-started', episode }
        let acc = ''
        for (const chunk of chunks) {
          acc += chunk
          const deltaEvent: Extract<AgentEvent, { kind: 'tool-call-args-delta' }> = {
            kind: 'tool-call-args-delta',
            callId: call.callId,
            toolName: call.toolName,
            delta: chunk,
            partialJson: acc,
            episode,
          }
          emittedDeltas.push(deltaEvent)
          yield deltaEvent
        }
        notifyDeltasDone()
        await toolCallGate
        yield { kind: 'tool-call', call, episode }
        yield { kind: 'turn-done' }
      },
      async resume() {},
      tools: () => [],
    }

    const harness = new AgentHarness({
      runtime,
      executeTool,
      plugins: [recorder],
    })

    const consumePromise = (async () => {
      for await (const event of harness.send('创建契约测试节点')) {
        harnessEvents.push(event)
      }
    })()

    // 等待全部 delta 发出且完整 tool-call 尚未到达
    await deltasDone
    await Promise.resolve()
    const snapshotDuringDeltas = store.getSnapshot()
    const sessionToolEventsDuringDeltas = session
      .events()
      .filter((e) => e.kind === 'tool-call' || e.kind === 'tool-result' || e.kind === 'canvas')

    expect({
      executeCalls: executeTool.mock.calls.length,
      storeElements: Object.keys(snapshotDuringDeltas.document.elements).length,
      storeTxns: snapshotDuringDeltas.transactions.length,
      sessionToolEvents: sessionToolEventsDuringDeltas.length,
      toolStartedCount: harnessEvents.filter((e) => e.kind === 'tool-started').length,
    }).toEqual({
      executeCalls: 0,
      storeElements: 0,
      storeTxns: 0,
      sessionToolEvents: 0,
      toolStartedCount: 0,
    })

    // 校验所有契约不变量
    expect(emittedDeltas).toHaveLength(2)
    expect(emittedDeltas.every((d) => d.delta.length > 0)).toBe(true)
    expect(emittedDeltas.every((d) => d.callId === call.callId)).toBe(true)
    expect(emittedDeltas.every((d) => d.episode === episode)).toBe(true)
    expect(emittedDeltas.map((d) => d.delta).join('')).toBe(emittedDeltas.at(-1)?.partialJson)
    expect(JSON.parse(emittedDeltas.at(-1)!.partialJson)).toEqual(call.input)

    // 放行完整 tool-call 后才触发执行
    releaseToolCall()
    await consumePromise

    expect(executeTool).toHaveBeenCalledTimes(1)
    expect(harnessEvents.some((e) => e.kind === 'tool-started')).toBe(true)
    expect(harnessEvents.some((e) => e.kind === 'tool-finished')).toBe(true)
    expect(session.events().some((e) => e.kind === 'tool-call')).toBe(true)
    expect(session.events().some((e) => e.kind === 'tool-result')).toBe(true)
    expect(harnessEvents.at(-1)?.kind).toBe('turn-finished')
  })

  it('旧 switch 消费方收到 tool-call-args-delta 时安全忽略且不抛错', () => {
    const events: AgentEvent[] = [
      { kind: 'episode-started', episode: 'ep-legacy' },
      {
        kind: 'tool-call-args-delta',
        callId: 'call-legacy-1',
        toolName: 'create_elements',
        delta: '{"elements":',
        partialJson: '{"elements":',
        episode: 'ep-legacy',
      },
      { kind: 'text-delta', text: '完成' },
      { kind: 'text-done' },
      { kind: 'turn-done' },
    ]

    const legacyTexts: string[] = []
    let sawEpisode = ''
    for (const event of events) {
      switch (event.kind) {
        case 'episode-started':
          sawEpisode = event.episode
          break
        case 'text-delta':
          legacyTexts.push(event.text)
          break
        case 'text-done':
        case 'tool-call':
        case 'turn-done':
        case 'error':
        case 'request':
        case 'compaction':
          break
      }
    }

    expect(sawEpisode).toBe('ep-legacy')
    expect(legacyTexts).toEqual(['完成'])
  })
})
