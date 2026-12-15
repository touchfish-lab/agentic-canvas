import { describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import {
  buildConnectorElement,
  buildShapeElement,
} from '../../../canvas/interactions/userTransactions'
import { createCanvasStore } from '../../../canvas/store'
import { createEmptyCanvasDocument, type CanvasElement } from '../../../shared/element'
import type { ToolCall } from '../../../shared/tool-protocol'
import { AgentHarness } from '../../harness'

function flow(count: number) {
  const cards = Array.from({ length: count }, (_, i) => ({
    ...buildShapeElement({ x: 220 * i, y: 80 }, 'rectangle', '步骤' + i),
    id: 'card' + i,
  }))
  const edges = cards.slice(1).map((to, i) => ({
    ...buildConnectorElement(cards[i]!, to, 'auto', 'auto'),
    id: 'edge' + i,
  }))
  return { cards, edges }
}

const byId = (items: readonly CanvasElement[]) => Object.fromEntries(items.map((el) => [el.id, el]))

// 记录交给真实工具的目标，并独立核对落库结果，防止只修正回复文字。
async function run(
  message: string,
  items: readonly CanvasElement[],
  selected: readonly string[] = [],
  mentions: readonly string[] = [],
) {
  const store = createCanvasStore({ ...createEmptyCanvasDocument(), elements: byId(items) })
  store.setSelection(selected)
  const { panelDeps } = createAppAssembly(store, { getMentionedIds: () => mentions })
  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
    guardToolCall: panelDeps.guardToolCall,
    context: panelDeps.context,
  })
  const calls: ToolCall[] = []
  let text = ''
  for await (const event of harness.send(message)) {
    if (event.kind === 'tool-started') calls.push(event.call)
    if (event.kind === 'text-delta') text += event.text
  }
  return {
    calls,
    text,
    elements: store.getDocument().elements,
    transactions: store.getSnapshot().transactions,
  }
}

describe('离线删除连线（#331）', () => {
  it.each(['请删除全部连线', '移除所有连线', '清空连线', '请仅删除画布上的所有连接线。'])(
    '%s 只提交 15 条连线，保留 16 张原卡片',
    async (instruction) => {
      const { cards, edges } = flow(16)
      const result = await run(instruction, [...cards, ...edges])
      expect(result.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: edges.map((e) => e.id) } },
      ])
      expect(result.transactions).toHaveLength(1)
      expect(result.elements).toEqual(byId(cards))
    },
  )

  it('一条连线不触发批量保护时仍保留两个端点', async () => {
    const { cards, edges } = flow(2)
    const result = await run('清空连线', [...cards, ...edges])
    expect(result.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['edge0'] } },
    ])
    expect(result.elements).toEqual(byId(cards))
  })

  it('混合选区只删其中的连线，显式提及优先于选区并去重', async () => {
    const { cards, edges } = flow(3)
    const items = [...cards, ...edges]
    const selected = ['card0', 'edge0']
    const selection = await run('删除选中的连线', items, selected)
    expect(selection.elements).toEqual(byId([...cards, edges[1]!]))
    const mentioned = await run('针对元素 矩形「全部」、连线：删除全部连线', items, selected, [
      'card1',
      'edge1',
      'edge1',
    ])
    expect(mentioned.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['edge1'] } },
    ])
    expect(mentioned.elements).toEqual(byId([...cards, edges[0]!]))
  })

  it('受控场景连线不参与整图清空，选中它也不会扩大范围', async () => {
    const { cards, edges } = flow(3)
    const scene: CanvasElement = {
      id: 'scene',
      type: 'scene',
      title: '路线',
      template: 'timeline',
      style: {},
      spec: {},
      position: { x: 0, y: 0 },
      size: { width: 750, height: 200 },
    }
    const managed = { ...edges[1]!, sceneId: scene.id }
    const items = [...cards, scene, edges[0]!, managed]
    const selection = await run('清空连线', items, [managed.id])
    expect(selection.calls).toEqual([])
    expect(selection.elements).toEqual(byId(items))
    const all = await run('清空连线', items)
    expect(all.elements).toEqual(byId([...cards, scene, managed]))
  })

  it.each([
    ['删除全部连线', ['card0'], []],
    ['移除所有连线', ['edge0'], ['card1']],
    ['清空连线', ['edge0'], ['missing']],
    ['清空选区内的所有连线', [], []],
    ['删除连线', [], []],
    ['针对元素 连线：清空连线', [], []],
  ] as const)('%s 无有效目标时不回退到整图', async (instruction, selected, mentions) => {
    const { cards, edges } = flow(3)
    const items = [...cards, ...edges]
    const result = await run(instruction, items, selected, mentions)
    expect(result.calls).toEqual([])
    expect(result.transactions).toEqual([])
    expect(result.elements).toEqual(byId(items))
    expect(result.text).toContain('连线')
  })

  it('只有一张卡片，清空连线不做任何修改', async () => {
    const { cards } = flow(1)
    const result = await run('清空连线', cards)
    expect(result.calls).toEqual([])
    expect(result.transactions).toEqual([])
    expect(result.elements).toEqual(byId(cards))
  })

  it.each([
    '请不要删除所有连线',
    '如何删除连线？',
    '删除全部 connectors',
    '删除所有虚线',
    '删除所有的红色连接线',
    '不要断开连线',
    '流程图：清空所有连线',
    '删除全部连线吗？',
    '删除所有红色连线',
    '请删除其中两条连线',
    '删除所有连线，保留最后一条',
    '请把所有连线删除吗',
    '不要清空连线，先体检并修复',
  ])('%s 不删除也不补线', async (instruction) => {
    const { cards, edges } = flow(3)
    const items = [...cards, edges[0]!]
    const result = await run(instruction, items, ['card0', 'card1', 'card2', 'edge0'])
    expect(result.calls).toEqual([])
    expect(result.transactions).toEqual([])
    expect(result.elements).toEqual(byId(items))
    expect(result.text).toContain('连线')
  })

  it.each([
    '删除所有红线',
    '移除所有指向终点的边',
    '清空两张卡片之间的线',
    '请删除选中的曲线吗？',
    '清除所有蓝色的边，其他保持不变',
    '删除全部 links',
    '移除所有 arrows',
    '清空所有 connections',
    '清空画布中所有折线，不要删节点',
  ])('%s 不能退回为普通删除', async (instruction) => {
    const { cards, edges } = flow(2)
    const items = [...cards, ...edges]
    for (const selected of [[], ['card0', 'edge0']]) {
      const result = await run(instruction, items, selected)
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
      expect(result.text).toContain('连线')
    }
  })

  it.each([
    '清空所有路径',
    '删除所有指向终点的关系',
    '删除全部元素吗？',
    '清空选中内容',
    '删除全部元素，保留右侧的两张卡片',
    '针对元素 矩形「附件」：清空全部元素',
  ])('%s 在缺少目标时不根据关键词清空全图', async (instruction) => {
    const { cards, edges } = flow(2)
    const items = [...cards, ...edges]
    const result = await run(instruction, items)
    expect(result.calls).toEqual([])
    expect(result.transactions).toEqual([])
    expect(result.elements).toEqual(byId(items))
  })

  it.each([
    '清空画布',
    '清空全部画布元素',
    '请清空整个画布',
    '请删除所有元素。',
    '清空当前画布上的所有元素',
    '请帮我清空全部元素！',
    '清空',
  ])('%s 仍允许明确地清空整图', async (instruction) => {
    const { cards, edges } = flow(2)
    const result = await run(instruction, [...cards, ...edges])
    expect(result.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['card0', 'card1'] } },
    ])
    expect(result.elements).toEqual({})
  })

  it('时间线标题的「取消」不误判为删除线', async () => {
    const result = await run('生成订单取消的处理时间线', [])
    expect(result.calls.map((c) => c.toolName)).toEqual(['create_scene'])
  })

  it('按提及删除左边的节点不被边的简称拦截', async () => {
    const { cards, edges } = flow(2)
    const result = await run('请删除左边的节点', [...cards, ...edges], [], ['card0'])
    expect(result.elements).toEqual(byId([cards[1]!]))
  })

  it('保留明确的建图指令，步骤中可出现删除连线字样', async () => {
    const result = await run('流程图：创建图形 → 删除连线', [])
    expect(result.calls.map((c) => c.toolName)).toEqual(['create_elements'])
  })

  it('保留普通清空和按选区删除的级联语义，不把提及名称当作连线指令', async () => {
    const { cards, edges } = flow(3)
    const items = [...cards, ...edges]
    expect((await run('请清空全部元素', items)).elements).toEqual({})
    const selection = await run('请删除选中的元素', items, ['card0'])
    expect(selection.elements).toEqual(byId([...cards.slice(1), edges[1]!]))
    const mentioned = await run('针对元素 矩形「连线」：删除', items, [], ['card0'])
    expect(mentioned.elements).toEqual(selection.elements)
  })
})
