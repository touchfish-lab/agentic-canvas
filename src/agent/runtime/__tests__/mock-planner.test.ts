/**
 * 离线智能动态规划 Mock Runtime 测试：
 * 覆盖动态路由（画布创建、防重叠追加、场景路由及回退、历史总结、体检与一键修复、
 * 搜索、连线、整理、选区问答）以及静态 ScriptedRuntime.load(script) 兼容承诺。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import { AgentSession, SessionRecorder } from '../../session'
import { buildSessionHistory } from '../../session/history'
import type { AgentEvent, ScriptedRuntime, ToolRegistryFacade } from '../../../shared/agent-runtime'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import { createMockRuntimeProvider } from '../mock'
import { createSmartMockPlanner } from '../mock-planner'

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

async function runTurn(
  harness: AgentHarness,
  message: string,
): Promise<{
  readonly text: string
  readonly tools: readonly string[]
}> {
  const chunks: string[] = []
  const tools: string[] = []
  for await (const event of harness.send(message)) {
    if (event.kind === 'text-delta') chunks.push(event.text)
    if (event.kind === 'tool-started') tools.push(event.call.toolName)
  }
  return { text: chunks.join(''), tools }
}

function makeHarnessSetup(localActorId = 'local-user-1') {
  const store = createCanvasStore()
  const session = new AgentSession('canvas-mock-test', new MemoryStorage())
  const recorder = new SessionRecorder(session)
  const { panelDeps } = createAppAssembly(store, {
    getLocalActorIds: () => localActorId,
    getPeerNames: () => ({ 'peer-alice': '产品经理 Alice' }),
  })
  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
    guardToolCall: panelDeps.guardToolCall,
    context: panelDeps.context,
    history: () => buildSessionHistory(session.surfaceEvents()),
    plugins: [recorder],
  })
  return { store, session, harness }
}

describe('离线智能动态规划 Mock Runtime', () => {
  it('空白画布生成示例流程图与非空画布追加创建互不重叠', async () => {
    const { store, harness } = makeHarnessSetup()

    const first = await runTurn(harness, '生成示例流程图')
    expect(first.tools).toEqual(['create_elements'])
    expect(first.text).toContain('创建 6 个元素')
    const firstIds = Object.keys(store.getDocument().elements)
    expect(firstIds).toHaveLength(6)

    const firstNodes = Object.values(store.getDocument().elements).filter(
      (element) => element.type !== 'connector',
    )
    const firstMaxBottom = Math.max(
      ...firstNodes.map((element) => element.position.y + element.size.height),
    )

    const second = await runTurn(harness, '绘制审批流图')
    expect(second.tools).toEqual(['create_elements'])
    expect(Object.keys(store.getDocument().elements)).toHaveLength(12)

    const addedNodes = Object.values(store.getDocument().elements).filter(
      (element) => !firstIds.includes(element.id) && element.type !== 'connector',
    )
    expect(addedNodes.length).toBe(4)
    for (const added of addedNodes) {
      expect(added.position.y).toBeGreaterThanOrEqual(firstMaxBottom + 90)
    }
  })

  it('空白画布路由 create_scene 生成时间线，非空冲突时自适应降级追加', async () => {
    const emptySetup = makeHarnessSetup()
    const sceneTurn = await runTurn(emptySetup.harness, '画一条产品发布时间线')
    expect(sceneTurn.tools).toEqual(['create_scene'])
    const elements = Object.values(emptySetup.store.getDocument().elements)
    expect(elements.some((element) => element.type === 'scene')).toBe(true)

    // 非空画布先占满中心区，再请求思维导图验证重叠拒绝后自适应安全位置创建
    await runTurn(emptySetup.harness, '画一个核心模块思维导图')
    const totalAfterFallback = Object.keys(emptySetup.store.getDocument().elements).length
    expect(totalAfterFallback).toBeGreaterThan(elements.length)
  })

  it('版本总结与多人归因调用 summarize_canvas_history 并识别本地、远端与 Agent 事务', async () => {
    const { store, harness } = makeHarnessSetup('user-local')
    store.applyTransaction({
      id: 'tx-local',
      origin: 'user',
      actorId: 'user-local',
      episode: 'ep-local',
      hlc: { physical: Date.now() - 2000, counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'el-local-box',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 80, y: 80 },
            size: { width: 160, height: 64 },
            text: '需求输入口',
            style: {},
          },
        },
      ],
    })
    store.applyTransaction({
      id: 'tx-remote',
      origin: 'user',
      actorId: 'peer-alice',
      episode: 'ep-remote',
      hlc: { physical: Date.now() - 1000, counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'el-remote-box',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 320, y: 80 },
            size: { width: 160, height: 64 },
            text: '审批网关',
            style: {},
          },
        },
      ],
    })

    const txCountBefore = store.getSnapshot().transactions.length
    const summaryTurn = await runTurn(harness, '总结一下当前谁改了什么')
    expect(summaryTurn.tools).toEqual(['summarize_canvas_history'])
    expect(store.getSnapshot().transactions).toHaveLength(txCountBefore)
    expect(summaryTurn.text).toContain('el-local-box')
    expect(summaryTurn.text).toContain('el-remote-box')
    expect(summaryTurn.text).toContain('产品经理 Alice')
  })

  it('画布体检并自动修复孤立节点、重叠位置与空白图形，且复检通过', async () => {
    const { store, harness } = makeHarnessSetup()
    store.applyTransaction({
      id: 'tx-broken',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'ep-broken',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'el-a',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 100, y: 120 },
            size: { width: 160, height: 80 },
            text: '',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-b',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 130 },
            size: { width: 160, height: 80 },
            text: '校验阶段',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-c',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 420, y: 120 },
            size: { width: 160, height: 80 },
            text: '发布上线',
            style: {},
          },
        },
      ],
    })

    const fixTurn = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(fixTurn.tools[0]).toBe('inspect_canvas')
    expect(fixTurn.tools).toContain('connect_elements')
    expect(fixTurn.tools).toContain('arrange_elements')
    expect(fixTurn.tools).toContain('update_elements')
    expect(fixTurn.tools.at(-1)).toBe('inspect_canvas')
    expect(fixTurn.text).toContain('复检健康评分：100 分')

    const fixedA = store.getDocument().elements['el-a']
    expect(fixedA?.type === 'shape' ? fixedA.text.trim() : '').not.toBe('')
    const connectors = Object.values(store.getDocument().elements).filter(
      (item) => item.type === 'connector',
    )
    expect(connectors.length).toBeGreaterThanOrEqual(2)
  })

  it('搜索元素、补充连线、整理排布与选区问答全部基于真实画布状态响应', async () => {
    const { store, harness } = makeHarnessSetup()
    await runTurn(harness, '生成示例流程图')

    const searchTurn = await runTurn(harness, '搜索 Agent 推理')
    expect(searchTurn.tools).toEqual(['search_elements'])
    expect(searchTurn.text).toContain('Agent 推理')

    const firstShape = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'shape',
    )
    expect(firstShape).toBeDefined()
    store.setSelection([firstShape!.id])

    const inspectSelection = await runTurn(harness, '解释选中元素的内容')
    expect(inspectSelection.tools).toEqual([])
    expect(inspectSelection.text).toContain(firstShape!.id)

    const arrangeTurn = await runTurn(harness, '把元素纵向排列整理')
    expect(arrangeTurn.tools).toEqual(['arrange_elements'])
    expect(arrangeTurn.text).toContain('column')
  })

  it('显式调用 load(script) 时覆盖动态规划器并保持静态回放及拉取驱动时序', async () => {
    const store = createCanvasStore()
    const runtime = createMockRuntimeProvider({
      planTurn: createSmartMockPlanner({ getSnapshot: () => store.getSnapshot() }),
    }).createRuntime({
      config: {},
      registry: createBuiltinToolRegistry({
        getStoreSnapshot: () => store.getSnapshot(),
      }) as unknown as ToolRegistryFacade,
    }) as ScriptedRuntime

    runtime.load([
      {
        kind: 'call',
        call: { callId: 'static-1', toolName: 'inspect_canvas', input: {} },
      },
      { kind: 'say', text: '静态脚本接管成功' },
    ])

    const events: AgentEvent[] = []
    for await (const event of runtime.converse({ message: '总结历史' })) {
      events.push(event)
      if (event.kind === 'tool-call') {
        expect(event.call.toolName).toBe('inspect_canvas')
        expect(event.call.callId).toBe('static-1')
        runtime.resume(event.call.callId, {
          ok: true,
          toolName: event.call.toolName,
          callId: event.call.callId,
          affectedIds: [],
          summary: 'ok',
        })
      }
    }

    const spoken = events
      .filter(
        (event): event is Extract<AgentEvent, { kind: 'text-delta' }> =>
          event.kind === 'text-delta',
      )
      .map((event) => event.text)
      .join('')
    expect(spoken).toBe('静态脚本接管成功')
  })
})
