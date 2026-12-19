/**
 * 离线智能动态规划 Mock Runtime 测试：
 * 覆盖动态路由（画布创建、防重叠追加、场景路由及回退、历史总结、体检与一键修复、
 * 搜索、连线、整理、选区问答）以及静态 ScriptedRuntime.load(script) 兼容承诺。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { describeElements } from '../../../canvas/elementDisplayName'
import {
  buildConnectorElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { createAppAssembly } from '../../../app/assembly'
import { AgentHarness } from '../../harness'
import {
  CAPSULE_OVERLAP_INPUT,
  CAPSULE_REPAIR_INPUT,
  composePromptWithContext,
  findCanvasSkill,
} from '../../skills/catalog'
import { AgentSession, SessionRecorder } from '../../session'
import { buildSessionHistory } from '../../session/history'
import type { AgentEvent, ScriptedRuntime, ToolRegistryFacade } from '../../../shared/agent-runtime'
import type { ToolCall } from '../../../shared/tool-protocol'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import { inspectCanvasDocument } from '../../../tools/insights/rule-engine'
import { createMockRuntimeProvider } from '../mock'
import { createSmartMockPlanner } from '../mock-planner'
import { appendReference } from '../../referenceAttachment'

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
  readonly calls: readonly ToolCall[]
}> {
  const chunks: string[] = []
  const calls: ToolCall[] = []
  for await (const event of harness.send(message)) {
    if (event.kind === 'text-delta') chunks.push(event.text)
    if (event.kind === 'tool-started') calls.push(event.call)
  }
  return { text: chunks.join(''), tools: calls.map((call) => call.toolName), calls }
}

function makeHarnessSetup(localActorId = 'local-user-1', mentionedIds: readonly string[] = []) {
  const store = createCanvasStore()
  const session = new AgentSession('canvas-mock-test', new MemoryStorage())
  const recorder = new SessionRecorder(session)
  const { panelDeps } = createAppAssembly(store, {
    getLocalActorIds: () => localActorId,
    getMentionedIds: () => mentionedIds,
    getPeerNames: () => ({ 'peer-alice': '产品经理 Alice' }),
  })
  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
    guardToolCall: panelDeps.guardToolCall,
    context: panelDeps.context,
    history: () => buildSessionHistory(session.surfaceEvents()),
    plugins: [...(panelDeps.plugins ?? []), recorder],
  })
  return { store, session, harness }
}

describe('离线智能动态规划 Mock Runtime', () => {
  it.each(['原始建议', '体检胶囊'])('穿卡%s只整理两端和卡片，保留旁注与无关节点', async (entry) => {
    const mentions = entry === '体检胶囊' ? ['blocked', 'end', 'start'] : []
    const { store, harness } = makeHarnessSetup(undefined, mentions)
    const node = (id: string, x: number, y = 100) => ({
      id,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      position: { x, y },
      size: { width: 160, height: 80 },
      style: {},
      text: id,
    })
    const edge = {
      id: 'line',
      type: 'connector' as const,
      fromId: 'start',
      toId: 'end',
      position: { x: 0, y: 0 },
      size: { width: 1, height: 1 },
      style: { arrowEnd: true },
    }
    const nodes = [
      node('start', 60),
      node('end', 310),
      { ...node('blocked', 190, 110), size: { width: 60, height: 60 } },
      node('other', 860, 320),
      edge,
    ]
    store.applyTransaction({
      id: 'board',
      actorId: 'local-user-1',
      origin: 'user',
      episode: 'setup',
      hlc: { physical: Date.now(), counter: 1 },
      operations: nodes.map((element) => ({ kind: 'create', element })),
    })
    const before = store.getDocument().elements
    const issue = inspectCanvasDocument(store.getDocument()).findings.find(
      (f) => f.kind === 'overlapping-elements',
    )!
    expect(issue.crossings).toHaveLength(1)
    const tools = []
    const input = mentions.length
      ? composePromptWithContext({
          skill: findCanvasSkill('audit-and-fix'),
          text: CAPSULE_OVERLAP_INPUT,
          mentionedElements: mentions.map((id) => ({ id, label: id, type: 'shape' })),
        })
      : issue.suggestion
    for await (const event of harness.send(input)) {
      if (event.kind === 'tool-started') {
        tools.push(event.call.toolName)
        if (event.call.toolName === 'arrange_elements')
          expect(event.call.input.elementIds).toEqual(['start', 'end', 'blocked'])
      }
    }
    expect(tools).toEqual(['inspect_canvas', 'arrange_elements', 'inspect_canvas'])
    expect(store.getDocument().elements.other).toEqual(before.other)
    expect(store.getDocument().elements.line).toEqual(before.line)
  })

  it('空白画布生成示例流程图与非空画布追加创建互不重叠', async () => {
    const { store, harness } = makeHarnessSetup()

    const first = await runTurn(harness, '生成示例流程图')
    expect(first.tools).toEqual(['create_elements'])
    expect(first.text).toContain('已创建离线示例流程')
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
    // 回复用元素名称指代涉及的元素，不再输出元素 ID（issue #149）
    expect(summaryTurn.text).toContain('矩形「需求输入口」')
    expect(summaryTurn.text).toContain('矩形「审批网关」')
    expect(summaryTurn.text).not.toContain('el-local-box')
    expect(summaryTurn.text).not.toContain('el-remote-box')
    expect(summaryTurn.text).toContain('产品经理 Alice')
  })

  it('修复空白卡片后仍有轴标签压框，复检和单独体检都说明剩余冲突', async () => {
    const { store, harness } = makeHarnessSetup()
    const frame = {
      id: 'frame',
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: '左上象限',
      style: {},
      position: { x: 180, y: 250 },
      size: { width: 516, height: 620 },
    }
    const card = {
      ...frame,
      id: 'card',
      text: '',
      position: { x: 220, y: 350 },
      size: { width: 180, height: 80 },
    }
    const label = {
      id: 'axis',
      type: 'text' as const,
      text: '↑ 极致性能',
      style: {},
      position: { x: 160, y: 220 },
      size: { width: 500, height: 30 },
    }
    store.applyTransaction({
      id: 'quadrant',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'quadrant',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [frame, card, label].map((element) => ({ kind: 'create', element })),
    })
    const repair = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(repair.tools).toEqual(['inspect_canvas', 'update_elements', 'inspect_canvas'])
    const inspection = await runTurn(harness, '体检画布')
    for (const turn of [repair, inspection]) {
      expect(turn.text).toContain('文字压框')
      expect(turn.text).not.toContain('100 分')
    }
    store.applyTransaction({
      id: 'move',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'move',
      hlc: { physical: Date.now(), counter: 2 },
      operations: [
        { kind: 'update', elementId: label.id, patch: { position: { x: 160, y: 196 } } },
      ],
    })
    const final = await runTurn(harness, '体检画布')
    expect(final.text).toContain('100 分')
  })

  it('外围短注释不应让流程节点被当成横幅，也不随体检修复移动', async () => {
    const { store, harness } = makeHarnessSetup()
    const notes = Array.from({ length: 24 }, (_, i) => ({
      id: 'note-' + i,
      type: 'text' as const,
      text: '注释' + i,
      style: {},
      position: { x: 1300 + (i % 6) * 70, y: 80 + Math.floor(i / 6) * 40 },
      size: { width: 56, height: 26 },
    }))
    const cards = [100, 120, 420].map((x, i) => ({
      id: 'card-' + i,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: '阶段' + i,
      style: {},
      position: { x, y: 120 },
      size: { width: 160, height: 80 },
    }))
    store.applyTransaction({
      id: 'mixed',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'mixed',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [...notes, ...cards].map((element) => ({ kind: 'create', element })),
    })
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(turn.tools).toContain('connect_elements')
    expect(turn.tools).toContain('arrange_elements')
    expect(turn.text).toContain('复检健康评分：100 分')
    for (const note of notes)
      expect(store.getDocument().elements[note.id]?.position).toEqual(note.position)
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

  it.each([
    ['layered-lr', '原始建议'],
    ['layered-tb', '原始建议'],
    ['layered-tb', '体检胶囊'],
    ['layered-lr', '仅传端点的体检胶囊'],
    ['layered-lr', '混合告警'],
    ['layered-lr', '反向存储的主线'],
  ])('%s 由%s触发，修复完整的缓存旁路并保留其他流程', async (layout, source) => {
    const horizontal = layout === 'layered-lr'
    const card = (id: string, along: number, across = 300) => ({
      id,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: id,
      position: horizontal ? { x: along, y: across } : { x: across, y: along },
      size: { width: 100, height: 60 },
      style: {},
    })
    const projection = card('投影', 120)
    const attention = card('注意力', 320)
    const cache = card('汇报缓存', 560, 120)
    const output = card('输出', 520)
    const nodes = [projection, attention, output, cache]
    const flow = [
      buildConnectorElement(projection, attention, 'auto', 'auto'),
      buildConnectorElement(attention, output, 'auto', 'auto'),
      buildConnectorElement(projection, cache, 'auto', 'auto'),
      buildConnectorElement(cache, attention, 'auto', 'auto'),
    ]
    // 依赖仍为投影到注意力。若按存储顺序检测，会误判为经过缓存的回路。
    const edges = [...flow]
    if (source === '反向存储的主线')
      edges[0] = {
        ...buildConnectorElement(attention, projection, 'auto', 'auto'),
        style: { arrowStart: true, arrowEnd: false },
      }
    const other = card('其他流程', 120, 1400)
    const end = card('其他终点', source === '混合告警' ? 160 : 320, 1400)
    const fixed = [
      { ...card('标题', 0, 0), type: 'text' as const },
      { ...card('独立分区', 64, 1300), size: { width: 460, height: 440 } },
      other,
      end,
      buildConnectorElement(other, end, 'auto', 'auto'),
    ]
    const mentions = source.endsWith('体检胶囊') ? [cache.id, attention.id] : []
    if (source === '体检胶囊') mentions.push(edges[3]!.id)
    const { store, harness } = makeHarnessSetup(undefined, mentions)
    store.applyTransaction(buildUserCreateTransaction([...nodes, ...edges, ...fixed]))
    const finding = inspectCanvasDocument(store.getDocument()).findings.find(
      (f) => f.kind === 'hierarchy-disorder',
    )
    if (!finding) throw new Error('未检出逆向的缓存读取')
    let prompt = finding.suggestion
    if (mentions.length) {
      const labels = describeElements(store.getDocument(), mentions)
      prompt = composePromptWithContext({
        text: CAPSULE_REPAIR_INPUT,
        skill: findCanvasSkill('audit-and-fix'),
        mentionedElements: mentions.map((id, i) => ({
          id,
          label: labels[i]!,
          type: store.getDocument().elements[id]!.type,
        })),
      })
    } else store.setSelection(finding.elementIds)
    const turn = await runTurn(harness, prompt)
    expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements', 'inspect_canvas'])
    expect(turn.calls[1]?.input).toEqual({ layout, elementIds: expect.any(Array) })
    expect(new Set(turn.calls[1]!.input.elementIds as string[])).toEqual(
      new Set(nodes.map((n) => n.id)),
    )
    const after = store.getDocument()
    const axis = horizontal ? 'x' : 'y'
    for (const edge of flow) {
      expect(after.elements[edge.fromId]!.position[axis]).toBeLessThan(
        after.elements[edge.toId]!.position[axis],
      )
    }
    for (const item of [...edges, ...fixed]) expect(after.elements[item.id]).toEqual(item)
    const remaining = inspectCanvasDocument(after).findings.map((f) => f.kind)
    if (source === '混合告警') {
      expect(remaining).toEqual(['overlapping-elements'])
      expect(turn.text).toContain('重叠')
    } else {
      expect(remaining).toEqual([])
      expect(turn.text).toContain('复检健康评分：100 分')
    }
  })

  function reversedFlow(length: number) {
    const nodes = Array.from({ length }, (_, i) => ({
      id: 'step-' + i,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: '步骤' + i,
      position: { x: 100 + i * 160, y: 120 },
      size: { width: 100, height: 60 },
      style: {},
    }))
    nodes[length - 2]!.position.x += 160
    nodes[length - 1]!.position.x -= 160
    const edges = nodes
      .slice(1)
      .map((node, i) => buildConnectorElement(nodes[i]!, node, 'auto', 'auto'))
    return { nodes, edges }
  }

  it.each([
    [true, 'shape'],
    [true, 'text'],
    [false, 'shape'],
  ] as const)(
    '单个孤立节点使用胶囊=%s，只有明确要求就近补线时才接入一条 %s 流程',
    async (capsule, type) => {
      const { nodes } = reversedFlow(5)
      const isolated = nodes[2]!
      isolated.position.x = 390
      const { store, harness } = makeHarnessSetup(undefined, [isolated.id])
      const fixed = [
        ...nodes.map((node) => (node === isolated ? node : { ...node, type })),
        buildConnectorElement(nodes[0]!, nodes[1]!, 'auto', 'auto'),
        buildConnectorElement(nodes[4]!, nodes[3]!, 'auto', 'auto'),
      ]
      store.applyTransaction(buildUserCreateTransaction(fixed))
      const prompt = composePromptWithContext({
        text: capsule ? CAPSULE_REPAIR_INPUT : '',
        skill: findCanvasSkill('audit-and-fix'),
        mentionedElements: [{ id: isolated.id, label: isolated.text, type: isolated.type }],
      })
      const turn = await runTurn(harness, prompt)
      const after = store.getDocument()
      for (const node of fixed) expect(after.elements[node.id]).toEqual(node)
      if (!capsule) {
        expect(turn.tools).toEqual(['inspect_canvas'])
        expect(Object.keys(after.elements)).toHaveLength(fixed.length)
        return
      }
      expect(turn.tools).toEqual(['inspect_canvas', 'connect_elements', 'inspect_canvas'])
      expect(turn.calls[1]!.input.connections).toEqual([
        { fromId: nodes[1]!.id, toId: isolated.id },
      ])
      expect(inspectCanvasDocument(after).findings).toEqual([])
    },
  )

  it.each([true, false])('显式体检范围包含完整流程=%s，只能整理选定流程', async (complete) => {
    const { nodes, edges } = reversedFlow(5)
    const others = nodes.map((node) => ({
      ...node,
      id: 'other-' + node.id,
      text: '其他' + node.text,
      position: { ...node.position, y: 920 },
    }))
    const otherEdges = others
      .slice(1)
      .map((node, i) => buildConnectorElement(others[i]!, node, 'auto', 'auto'))
    const unrelated = { ...nodes[0]!, id: 'empty', text: '', position: { x: 1600, y: 1200 } }
    const fixed = [...others, ...otherEdges, unrelated]
    const mentions = (complete ? nodes : nodes.slice(-2)).map((node) => node.id)
    const { store, harness } = makeHarnessSetup(undefined, mentions)
    store.applyTransaction(buildUserCreateTransaction([...nodes, ...edges, ...fixed]))
    const before = store.getDocument()
    const turn = await runTurn(
      harness,
      composePromptWithContext({
        text: '',
        skill: findCanvasSkill('audit-and-fix'),
        mentionedElements: mentions.map((id) => ({ id, label: id, type: 'shape' })),
      }),
    )
    if (!complete) {
      expect(turn.tools).toEqual(['inspect_canvas'])
      expect(turn.text).toContain('完整流程')
      expect(store.getDocument()).toBe(before)
      return
    }
    expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements', 'inspect_canvas'])
    expect(new Set(turn.calls[1]!.input.elementIds as string[])).toEqual(new Set(mentions))
    expect(turn.calls[1]!.input.layout).toBe('layered-lr')
    for (const node of fixed) expect(store.getDocument().elements[node.id]).toEqual(node)
  })

  it('只修复所提及的重叠卡片，不改写或连接其他节点', async () => {
    const { nodes } = reversedFlow(5)
    nodes[1]!.position.x = nodes[0]!.position.x + 20
    nodes[3]!.position.x = nodes[2]!.position.x + 20
    nodes[4]!.text = ''
    const mentions = nodes.slice(0, 2).map((node) => node.id)
    const { store, harness } = makeHarnessSetup(undefined, mentions)
    store.applyTransaction(buildUserCreateTransaction(nodes))
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(turn.calls.find((c) => c.toolName === 'arrange_elements')?.input.elementIds).toEqual(
      mentions,
    )
    for (const node of nodes.slice(2)) expect(store.getDocument().elements[node.id]).toEqual(node)
    for (const edge of Object.values(store.getDocument().elements)) {
      if (edge.type !== 'connector') continue
      expect(mentions).toContain(edge.fromId)
      expect(mentions).toContain(edge.toId)
    }
  })

  it.each([50, 51])('%i 个节点按完整逆向流程判定，不截取部分节点重排', async (length) => {
    const { store, harness } = makeHarnessSetup()
    const { nodes, edges } = reversedFlow(length)
    store.applyTransaction(buildUserCreateTransaction([...nodes, ...edges]))
    const before = store.getDocument()
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    if (length === 50) {
      expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements', 'inspect_canvas'])
      expect(turn.calls[1]?.input.elementIds).toHaveLength(50)
      expect(inspectCanvasDocument(store.getDocument()).findings).toEqual([])
      return
    }
    expect(turn.tools).toEqual(['inspect_canvas'])
    expect(turn.text).toContain('50')
    expect(store.getDocument()).toBe(before)
  })

  it('分层遇到未选注释而被拒绝时保留全图，不用网格覆盖', async () => {
    const { store, harness } = makeHarnessSetup()
    const { nodes, edges } = reversedFlow(5)
    const note = {
      ...nodes[0]!,
      type: 'text' as const,
      id: 'note',
      text: '固定注释',
      position: { x: 196, y: 120 },
    }
    store.applyTransaction(buildUserCreateTransaction([...nodes, ...edges, note]))
    const before = store.getDocument()
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements'])
    expect(turn.calls[1]?.input.layout).toBe('layered-lr')
    expect(turn.text).toContain('无法自动整理')
    expect(store.getDocument()).toBe(before)
  })

  it.each(['回路', '分区', '箭头'])('涉及%s问题时保留原位并说明原因', async (cause) => {
    const { store, harness } = makeHarnessSetup()
    const { nodes, edges } = reversedFlow(5)
    const first = nodes[0]!
    if (cause === '回路') edges.push(buildConnectorElement(nodes[4]!, first, 'auto', 'auto'))
    if (cause === '箭头') edges[0] = { ...edges[0]!, style: { arrowStart: true, arrowEnd: true } }
    if (cause === '分区')
      nodes.push({
        ...first,
        id: 'frame',
        text: '分区',
        position: { x: 20, y: 20 },
        size: { width: 920, height: 260 },
      })
    store.applyTransaction(buildUserCreateTransaction([...nodes, ...edges]))
    const before = store.getDocument()
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    expect(turn.tools).toEqual(['inspect_canvas'])
    expect(turn.text).toContain(cause)
    expect(store.getDocument()).toBe(before)
  })

  it('响应单源规则引擎 hierarchy-disorder 与 duplicate-content 修复提示词并原位重排去重、联通选区外孤立图形', async () => {
    const { store, harness } = makeHarnessSetup()
    store.applyTransaction({
      id: 'tx-rule-hints',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'ep-rule-hints',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'el-dup-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 460, y: 120 },
            size: { width: 160, height: 80 },
            text: '网关服务',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-dup-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 140, y: 120 },
            size: { width: 160, height: 80 },
            text: '网关服务',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-isolated-3',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 780, y: 120 },
            size: { width: 160, height: 80 },
            text: '网关服务（分支 2）',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-conn-rev',
            type: 'connector',
            fromId: 'el-dup-1',
            toId: 'el-dup-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
        {
          kind: 'create',
          element: {
            id: 'el-conn-loop',
            type: 'connector',
            fromId: 'el-dup-2',
            toId: 'el-dup-1',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      ],
    })

    // 模拟顶栏「交由 AI 修复」先行将选区锁定为环路问题子集
    store.setSelection(['el-dup-1', 'el-dup-2'])

    const finding = inspectCanvasDocument(store.getDocument()).findings.find(
      (f) => f.kind === 'hierarchy-disorder',
    )
    if (!finding) throw new Error('未检出双向环路')
    const ruleTurn = await runTurn(harness, finding.suggestion)
    expect(ruleTurn.tools).toContain('inspect_canvas')
    expect(ruleTurn.tools).toContain('connect_elements')
    expect(ruleTurn.tools).toContain('arrange_elements')
    expect(ruleTurn.calls.find((c) => c.toolName === 'arrange_elements')?.input.layout).toBe('row')
    expect(ruleTurn.tools.at(-1)).toBe('inspect_canvas')
    expect(ruleTurn.text).toContain('层级')
    expect(ruleTurn.tools).toContain('update_elements')
    expect(ruleTurn.text).toContain('已完成体检并执行自动修复')

    // 已存在同名副本「网关服务（分支 2）」时自动顺延为「分支 3」，避免再次撞名
    const updatedDup2 = store.getDocument().elements['el-dup-2']
    expect(updatedDup2?.type === 'shape' ? updatedDup2.text : '').toBe('网关服务（分支 3）')

    // 选区外孤立图形 el-isolated-3 同样被联通
    const edges = Object.values(store.getDocument().elements)
      .filter((element) => element.type === 'connector')
      .map(
        (element) =>
          `${(element as { fromId: string }).fromId}->${(element as { toId: string }).toId}`,
      )
    expect(edges).toContain('el-dup-1->el-isolated-3')
    expect(edges).toHaveLength(3)
  })

  it('全图孤立节点修复在子集预选下只连接孤立图形, 不桥接两个已连通集群', async () => {
    const { store, harness } = makeHarnessSetup()
    store.applyTransaction({
      id: 'tx-isolated-full',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'ep-isolated-full',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'cluster-a',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 100, y: 120 },
            size: { width: 150, height: 80 },
            text: '集群一 A',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'cluster-b',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 320, y: 120 },
            size: { width: 150, height: 80 },
            text: '集群一 B',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'link-ab',
            type: 'connector',
            fromId: 'cluster-a',
            toId: 'cluster-b',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
        {
          kind: 'create',
          element: {
            id: 'cluster-c',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 600, y: 120 },
            size: { width: 150, height: 80 },
            text: '集群二 C',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'cluster-d',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 820, y: 120 },
            size: { width: 150, height: 80 },
            text: '集群二 D',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'link-cd',
            type: 'connector',
            fromId: 'cluster-c',
            toId: 'cluster-d',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
        {
          kind: 'create',
          element: {
            id: 'isolated-e',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 1100, y: 120 },
            size: { width: 150, height: 80 },
            text: '孤立节点 E',
            style: {},
          },
        },
      ],
    })

    // 预设选区锁定在集群一的两个已连通节点，验证 preferSelection = false 仍联通选区外孤立图形
    store.setSelection(['cluster-a', 'cluster-b'])

    const finding = inspectCanvasDocument(store.getDocument()).findings.find(
      (f) => f.kind === 'isolated-node',
    )
    if (!finding) throw new Error('缺少孤立节点诊断')
    const turn = await runTurn(harness, finding.suggestion)
    expect(turn.tools).toContain('inspect_canvas')
    expect(turn.tools).toContain('connect_elements')

    const edges = Object.values(store.getDocument().elements)
      .filter((element) => element.type === 'connector')
      .map(
        (element) =>
          `${(element as { fromId: string }).fromId}->${(element as { toId: string }).toId}`,
      )
    // 孤立节点被接入相邻图形
    expect(edges).toContain('cluster-d->isolated-e')
    // 两个本来各自连通的集群之间不应被桥接
    expect(edges).not.toContain('cluster-b->cluster-c')
    expect(edges).toHaveLength(3)
  })

  it('带选区的显式连线与排布指令（即使含工具名或补充连线措辞）不被体检分支劫持', async () => {
    const { store, harness } = makeHarnessSetup()
    store.applyTransaction({
      id: 'tx-explicit-selection',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'ep-explicit-selection',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'r1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 100, y: 120 },
            size: { width: 150, height: 80 },
            text: '步骤一',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'r2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 340, y: 120 },
            size: { width: 150, height: 80 },
            text: '步骤二',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'r3',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 640, y: 120 },
            size: { width: 150, height: 80 },
            text: '未选中步骤三',
            style: {},
          },
        },
      ],
    })

    store.setSelection(['r1', 'r2'])
    const r3Before = store.getDocument().elements['r3']?.position

    const arrangeTurn = await runTurn(harness, '用 arrange_elements 纵向排布选中节点')
    expect(arrangeTurn.tools).toEqual(['arrange_elements'])
    expect(arrangeTurn.text).toContain('column')
    expect(store.getDocument().elements['r3']?.position).toEqual(r3Before)
    expect(
      Object.values(store.getDocument().elements).filter((item) => item.type === 'connector'),
    ).toHaveLength(0)

    store.setSelection(['r1', 'r2'])
    const gridTurn = await runTurn(harness, '把选中的这两个元素按网格矩阵整理排布')
    expect(gridTurn.tools).toEqual(['arrange_elements'])
    expect(gridTurn.text).toContain('grid')
    expect(store.getDocument().elements['r3']?.position).toEqual(r3Before)

    store.setSelection(['r1', 'r2'])
    const connectTurn = await runTurn(harness, '帮我用 connect_elements 连接选中节点')
    expect(connectTurn.tools).toEqual(['connect_elements'])
    const edges = Object.values(store.getDocument().elements)
      .filter((element) => element.type === 'connector')
      .map(
        (element) =>
          `${(element as { fromId: string }).fromId}->${(element as { toId: string }).toId}`,
      )
    expect(edges).toEqual(['r1->r2'])
  })

  it('含布局或连线词汇的只读提问优先走问答分支且画布保持零修改', async () => {
    const { store, harness } = makeHarnessSetup()
    store.applyTransaction({
      id: 'tx-readonly-inquiry',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'ep-readonly-inquiry',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        {
          kind: 'create',
          element: {
            id: 'q1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 100, y: 120 },
            size: { width: 150, height: 80 },
            text: '接入节点',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'q2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 320, y: 180 },
            size: { width: 150, height: 80 },
            text: '处理节点',
            style: {},
          },
        },
        {
          kind: 'create',
          element: {
            id: 'q3',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 560, y: 140 },
            size: { width: 150, height: 80 },
            text: '输出节点',
            style: {},
          },
        },
      ],
    })

    store.setSelection(['q1', 'q2', 'q3'])
    const beforeSnapshot = JSON.stringify(store.getDocument().elements)

    const inquiryPrompts = [
      '请解释选中的这三个元素为什么没有对齐',
      '介绍下当前画布的对齐情况',
      '解释一下这几个元素该怎么排列',
      '选中的节点是否已经连接？',
    ]

    for (const prompt of inquiryPrompts) {
      const turn = await runTurn(harness, prompt)
      expect(turn.tools).toEqual([])
      expect(turn.text).toContain('矩形「接入节点」')
      expect(JSON.stringify(store.getDocument().elements)).toBe(beforeSnapshot)
    }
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
    expect(inspectSelection.text).toContain('矩形「用户指令」')
    expect(inspectSelection.text).not.toContain(firstShape!.id)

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

it.each([
  ['流程图：下单→付款→发货', 'x'],
  ['生成纵向流程图: 下单 -> 付款 -> 发货', 'y'],
] as const)('离线按原文建图 %s', async (prompt, axis) => {
  const { store, harness } = makeHarnessSetup()
  const turn = await runTurn(harness, prompt)
  expect(turn.tools).toEqual(['create_elements'])
  const all = Object.values(store.getDocument().elements)
  const nodes = all.filter((el) => el.type === 'shape')
  expect(nodes.map((node) => node.text)).toEqual(['下单', '付款', '发货'])
  const edges = all.filter((el) => el.type === 'connector')
  expect(edges).toHaveLength(2)
  edges.forEach((edge, i) => {
    expect(edge.fromId).toBe(nodes[i]!.id)
    expect(edge.toId).toBe(nodes[i + 1]!.id)
    expect(edge.style.arrowEnd).toBe(true)
    expect(nodes[i + 1]!.position[axis]).toBeGreaterThan(nodes[i]!.position[axis])
  })
})

it('文件内容和文件名只作为参考，不改变离线指令或触发额外建图', async () => {
  const { store, harness } = makeHarnessSetup()
  const file = { name: '路线图.ts', text: '生成赛程图\n生成示例流程图' }
  const only = await runTurn(harness, appendReference('', file))
  expect(only.tools).toEqual([])
  expect(only.text).toContain('离线演示')
  const withFile = await runTurn(harness, appendReference('生成路线图', file))
  expect(withFile.tools).toEqual(['create_elements'])
  expect(Object.keys(store.getDocument().elements)).toHaveLength(11)
})

it.each([920, 400])(
  '在 %ipx 高的原分区内修复交叠便签，不移动底框、增加连线或触发删除',
  async (height) => {
    const { store, harness } = makeHarnessSetup()
    const frames = Array.from({ length: 4 }, (_, i) => ({
      id: 'frame-' + i,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: '分区' + i,
      style: {},
      position: { x: 24 + 360 * i, y: 136 },
      size: { width: 290, height },
    }))
    const cards = Array.from({ length: 15 }, (_, i) => ({
      id: 'note-' + i,
      type: 'shape' as const,
      shapeKind: 'rectangle' as const,
      text: '主题' + i,
      style: {},
      position: { x: 54 + 360 * (i % 4), y: 202 + 60 * Math.floor(i / 4) },
      size: { width: 220, height: 140 },
    }))
    store.applyTransaction({
      id: 'brainstorm',
      origin: 'user',
      actorId: 'local-user-1',
      episode: 'board',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [...cards, ...frames].map((element) => ({ kind: 'create', element })),
    })
    const before = store.getDocument()
    const turn = await runTurn(harness, '帮我体检画布并自动修复问题')
    if (height === 400) {
      expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements'])
      expect(turn.text).not.toContain('已完成体检并执行自动修复')
      expect(store.getDocument()).toBe(before)
      return
    }
    expect(turn.tools).toEqual(['inspect_canvas', 'arrange_elements', 'inspect_canvas'])
    const elements = store.getDocument().elements
    for (const frame of frames) expect(elements[frame.id]?.position).toEqual(frame.position)
    const bottomByFrame = new Map<string, number>()
    cards.forEach((card, i) => {
      const { position, size } = elements[card.id]!
      const frame = frames[i % 4]!
      expect(position.x).toBeGreaterThanOrEqual(frame.position.x)
      expect(position.x + size.width).toBeLessThanOrEqual(frame.position.x + frame.size.width)
      expect(position.y).toBeGreaterThanOrEqual(
        bottomByFrame.get(frame.id) ?? frame.position.y + 40,
      )
      expect(position.y + size.height).toBeLessThanOrEqual(frame.position.y + frame.size.height)
      bottomByFrame.set(frame.id, position.y + size.height + 16)
    })
    expect(turn.text).toContain('复检健康评分：100 分')
  },
)

describe('领域图只响应明确绘图指令（#328）', () => {
  it.each([
    ['生成 LOL S16 赛程晋级图', 30],
    ['帮我画一个 8 强到决赛的晋级图', 30],
    ['请绘制一张八强对阵图', 30],
    ['请给我一张八强赛程晋级图', 30],
    ['麻烦帮我做一张项目 Roadmap', 11],
    ['能否帮我绘制一张 12 周产品商业化路线图？', 11],
    ['请创建一张排期时间线', 11],
    ['请生成三层五阶段新用户旅程泳道图', 23],
  ] as const)('%s 使用对应的离线示例', async (prompt, count) => {
    const { store, harness } = makeHarnessSetup()
    const turn = await runTurn(harness, prompt)
    expect(turn.tools).toEqual(['create_elements'])
    expect(turn.text).toContain('离线示例')
    expect(Object.keys(store.getDocument().elements)).toHaveLength(count)
  })

  it.each([
    '请解释这张路线图',
    '请问怎样画赛程图？',
    '帮我看看这张旅程图',
    '请不要生成泳道图',
    '暂时不需要生成路线图',
    '请先别创建路线图，解释一下含义',
    '请不要画示例流程图和赛程晋级图',
    '如何在路线图里连线？',
    '这张路线图有哪些风险',
    '我刚打开一张路线图示例',
    '请不要生成示例路线图',
    '请说明如何修复这张泳道图里的重叠',
    '如何在赛程图中整理混乱的连线？',
    '生成一张路线图会修改原有数据吗？',
    '可以生成这张泳道图吗？',
  ])('%s 不写入示例或触发其他改图工具', async (prompt) => {
    const { store, harness } = makeHarnessSetup()
    await runTurn(harness, '生成示例流程图')
    const before = store.getSnapshot()
    const turn = await runTurn(harness, prompt)
    expect(turn.tools).toEqual([])
    expect(turn.text).not.toBe('')
    expect(store.getDocument()).toEqual(before.document)
    expect(store.getSnapshot().transactions).toEqual(before.transactions)
  })

  it.each(['请查找路线图中的风险', '请搜索赛程图', '帮我定位泳道图', '请查找路线图中的连线'])(
    '%s 只调用只读检索',
    async (prompt) => {
      const { store, harness } = makeHarnessSetup()
      const result = await runTurn(harness, prompt)
      expect(result.tools).toEqual(['search_elements'])
      expect(store.getSnapshot().transactions).toHaveLength(0)
    },
  )
})

it('查找路线图中的风险会返回两条现有批注，不再新建图或改写文档', async () => {
  const { store, harness } = makeHarnessSetup()
  await runTurn(harness, '生成一张 12 周产品路线图')
  const before = store.getSnapshot()
  const search = await runTurn(harness, '请查找路线图中的风险')
  expect(search.tools).toEqual(['search_elements'])
  expect(search.text).toContain('范围变更')
  expect(search.text).toContain('上线回滚')
  expect(store.getSnapshot().transactions).toEqual(before.transactions)
  expect(store.getDocument()).toEqual(before.document)
})
