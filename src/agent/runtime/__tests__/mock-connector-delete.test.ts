import { describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../../app/assembly'
import {
  buildConnectorElement,
  buildShapeElement,
  buildTextElement,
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

  it.each([
    '生成订单取消的处理时间线',
    '生成账号删除的处理时间线示例',
    '绘制数据清除的时间线示例',
    '生成订单删除的处理时间线',
    '请做一份账号删除的处理时间线示例',
    '麻烦给我做一份数据清除的时间线',
  ])('建图时「时间线」不当成删线指令 %s', async (message) => {
    const result = await run(message, [])
    expect(result.calls.map((c) => c.toolName)).toEqual(['create_scene'])
  })

  it.each(['请不要生成路线图', '请不要生成账号删除的路线图', '先别画数据清除的时间线'])(
    '明确拒绝建图既不写入，也不误报删线 %s',
    async (message) => {
      const { cards, edges } = flow(2)
      const items = [...cards, ...edges]
      const result = await run(message, items, ['card0', 'edge0'])
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
      expect(result.text).toContain('没有生成')
      expect(result.text).not.toContain('删除哪些连线')
    },
  )

  it.each([
    '请删除左边的节点',
    '删除右边那张卡片',
    '清除上边的便签',
    '移除旁边的矩形',
    '删除左边第二个节点',
    '删除左边第二个卡片',
    '移除右边的第 2 张卡片',
  ])('方位词不影响按提及删除 %s', async (message) => {
    const { cards, edges } = flow(2)
    const result = await run(message, [...cards, ...edges], [], ['card0'])
    expect(result.elements).toEqual(byId([cards[1]!]))
  })

  it.each([
    ['rectangle', '矩形'],
    ['circle', '椭圆'],
    ['diamond', '菱形'],
    ['triangle', '三角形'],
    ['hexagon', '六边形'],
    ['star', '星形'],
  ] as const)('画布上的 %s 名称不被当作连线', async (kind, label) => {
    const { cards, edges } = flow(2)
    const shape = buildShapeElement({ x: -180, y: 20 }, kind, '独立图形')
    const result = await run('删除左边的' + label, [...cards, ...edges, shape], [shape.id])
    expect(result.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: [shape.id] } },
    ])
    expect(result.elements).toEqual(byId([...cards, ...edges]))
  })

  it('图片和文本框可按提及删除，序数不用于猜测多个选中项中的目标', async () => {
    const { cards, edges } = flow(2)
    const image: CanvasElement = {
      type: 'image',
      id: 'photo',
      src: 'data:image/png;base64,AA==',
      position: { x: -220, y: 60 },
      size: { width: 64, height: 48 },
      style: {},
    }
    const text = buildTextElement({ x: -100, y: 60 }, '文本')
    const items = [...cards, ...edges, image, text]
    for (const [message, id] of [
      ['删除左边的图片', image.id],
      ['删除左边第二个文本框', text.id],
    ] as const) {
      const result = await run(message, items, ['card0'], [id])
      expect(result.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: [id] } },
      ])
      expect(result.elements).toEqual(byId(items.filter((el) => el.id !== id)))
    }
    for (const [message, selected] of [
      ['删除左边第二个节点', ['card0', 'card1']],
      ['删除左边的图片', ['card0']],
    ] as const) {
      const result = await run(message, items, selected)
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
    }
  })

  it.each([
    '删除选中的边（只删一条）',
    '删除选中节点之间的边(仅红色)',
    '删除选中的红线之一',
    '删除线的标签',
    '删除线上文字',
    '删除选中边上的标签',
    '删除选中的第一条边即可',
    '删除那条线…',
    '删除红线就好',
    '清空选区里的边后再整理',
    '删除选中节点的时间线标签',
    '删除左边的节点和右边的红线之一',
    '删除左边第二条边',
    '删除六边形旁边的边（只删一条）',
    '请删除选中卡片的红线并重新排版',
  ])('混合选区与提及中简称出现在句中也不提交端点 %s', async (message) => {
    const { cards, edges } = flow(3)
    const items = [...cards, ...edges]
    for (const mentions of [[], ['card1', 'edge1']]) {
      const result = await run(message, items, ['card0', 'edge0'], mentions)
      expect(result.calls).toEqual([])
      expect(result.transactions).toHaveLength(0)
      expect(result.elements).toEqual(byId(items))
      expect(result.text).toContain('连线')
    }
  })

  it.each(['删除选中的边', '移除所选的线'])('明确操作 %s 仅删除目标连线', async (message) => {
    const { cards, edges } = flow(3)
    const result = await run(message, [...cards, ...edges], ['card0', 'edge0'])
    expect(result.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['edge0'] } },
    ])
    expect(result.elements).toEqual(byId([...cards, edges[1]!]))
  })

  it.each([
    '请删除选中节点之间的关系',
    '清除选中的路径',
    '删除选中节点之间的指向',
    '清空选中的关联',
    '删除选中元素间的依赖',
    '移除选中节点的备注',
    '删除选中图形的文字',
    '删除选中节点的内容会怎样',
    '删除选中的标签',
    '请移除选中的关系，留下节点',
  ])('无法识别的对象不等于选区中的所有元素 %s', async (instruction) => {
    const { cards, edges } = flow(2)
    const items = [...cards, ...edges]
    for (const mentioned of [[], ['card1']]) {
      for (const selected of [['card0'], ['card0', 'edge0']]) {
        const result = await run(instruction, items, selected, mentioned)
        expect(result.calls).toEqual([])
        expect(result.transactions).toEqual([])
        expect(result.elements).toEqual(byId(items))
        expect(result.text).toContain('无法确定删除范围')
      }
    }
  })

  it('明确指代这些卡片时可按选区删除，指定数量和名称时核对提及目标', async () => {
    const { cards, edges } = flow(3)
    const items = [
      { ...cards[0]!, text: '废弃草稿 A' },
      { ...cards[1]!, text: '废弃草稿 B' },
      cards[2]!,
      ...edges,
    ]
    const selected = ['card0', 'card1']
    const plain = await run('请帮我删除选中的这些卡片', items, selected)
    expect(plain.elements).toEqual(byId([cards[2]!]))
    const mentioned = await run('请删除这两个废弃草稿节点', items, ['card2'], selected)
    expect(mentioned.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: selected } },
    ])
    expect(mentioned.elements).toEqual(plain.elements)
    for (const message of [
      '请删除这三个废弃草稿节点',
      '删除这两个草稿 A 节点',
      '删除这两个生产节点',
    ]) {
      const result = await run(message, items, ['card2'], selected)
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
    }
  })

  it.each(['删除它', '请删除这个', '删除选中的那个', '请删除右边那张卡片'])(
    '单数指代「%s」不能直接删除多个对象',
    async (instruction) => {
      const { cards, edges } = flow(3)
      const items = [...cards, ...edges]
      const result = await run(instruction, items, ['card0', 'edge0'])
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
      const explicit = await run(instruction, items, ['card0', 'edge0'], ['card2'])
      expect(explicit.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: ['card2'] } },
      ])
    },
  )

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

describe('普通删除保留元素类别（#331）', () => {
  it.each(['删除选中的节点', '清除所选节点并补充连线', '删除所有节点', '清空图形'])(
    '%s 只命中连线时不回退到选区或整图，混选时保留无关线',
    async (message) => {
      const { cards, edges } = flow(4)
      const items = [...cards, ...edges]
      for (const [selected, mentions] of [
        [['edge0'], []],
        [['card0'], ['edge0']],
      ] as const) {
        const result = await run(message, items, selected, mentions)
        expect(result.calls).toEqual([])
        expect(result.transactions).toEqual([])
        expect(result.elements).toEqual(byId(items))
      }
      const mixed = ['card3', 'edge0']
      for (const [selected, mentions] of [
        [mixed, []],
        [['card0'], mixed],
      ] as const) {
        const result = await run(message, items, selected, mentions)
        expect(result.calls).toMatchObject([
          { toolName: 'delete_elements', input: { elementIds: ['card3'] } },
        ])
        expect(result.transactions).toHaveLength(1)
        expect(result.elements).toEqual(byId([...cards.slice(0, 3), ...edges.slice(0, 2)]))
        if (message.includes('补充')) expect(result.text).toContain('未执行补线')
      }
    },
  )

  it('删除图形保留独立文本、图片、场景和受控子元素，明确并列时才移除其他线', async () => {
    const { cards, edges } = flow(2)
    const title = buildTextElement({ x: 10, y: -80 }, '标题')
    const image: CanvasElement = {
      id: 'photo',
      type: 'image',
      src: 'data:image/png;base64,AA==',
      position: { x: 360, y: -80 },
      size: { width: 60, height: 60 },
      style: {},
    }
    const scene: CanvasElement = {
      id: 'scene',
      type: 'scene',
      title: '阶段',
      template: 'timeline',
      spec: {},
      position: { x: 100, y: 350 },
      size: { width: 750, height: 200 },
      style: {},
    }
    const child = { ...cards[0]!, id: 'child', sceneId: scene.id }
    const other = buildConnectorElement(title, image, 'auto', 'auto')
    const rest = [title, image, scene, child]
    const items = [...cards, ...edges, ...rest, other]
    for (const [message, selected] of [
      ['删除全部图形', []],
      ['删除所选的图形', items.map((el) => el.id)],
    ] as const) {
      const result = await run(message, items, selected)
      expect(result.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: ['card0', 'card1'] } },
      ])
      expect(result.elements).toEqual(byId([...rest, other]))
    }
    const both = await run('清空图形和连线', items)
    expect(both.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['card0', 'card1', other.id] } },
    ])
    expect(both.elements).toEqual(byId(rest))
    const nodes = await run('删除全部节点', items)
    expect(nodes.elements).toEqual(byId([scene, child]))
  })

  it('方位不能把圆形指向矩形，方块与便签也不能指向独立标题', async () => {
    const { cards } = flow(1)
    const title = buildTextElement({ x: 0, y: 0 }, '标题')
    const circle = buildShapeElement({ x: 340, y: 0 }, 'circle', '圆形')
    const items = [...cards, title, circle]
    for (const [message, id] of [
      ['删除左边的圆形', 'card0'],
      ['删除选中的方块', title.id],
      ['删除所选的便签', title.id],
      ['删除左边的图形', title.id],
      ['删除所选的方块', circle.id],
    ] as const) {
      const result = await run(message, items, ['card0'], [id])
      expect(result.calls).toEqual([])
      expect(result.transactions).toEqual([])
      expect(result.elements).toEqual(byId(items))
    }
    for (const [message, id] of [
      ['删除左边的圆形', circle.id],
      ['删除选中的方块', 'card0'],
    ] as const) {
      const result = await run(message, items, [id])
      expect(result.elements).toEqual(byId(items.filter((el) => el.id !== id)))
    }
  })

  it.each(['删除所选的元素', '删除所选的节点和连线', '删除选中的图形及连线'])(
    '%s 仍能明确选中无关连线一并删除',
    async (message) => {
      const { cards, edges } = flow(4)
      const selected = ['card3', 'edge0']
      const result = await run(message, [...cards, ...edges], selected)
      expect(result.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: selected } },
      ])
      expect(result.elements).toEqual(byId([...cards.slice(0, 3), edges[1]!]))
    },
  )
})

describe('删除指令中提及补线或明确并列的连线（#332）', () => {
  it.each(['请清空全部元素和连线', '删除所有节点及连线。', '请移除所有画布元素与连接线'])(
    '%s 沿用节点和级联删除',
    async (message) => {
      const { cards, edges } = flow(3)
      const result = await run(message, [...cards, ...edges])
      expect(result.calls).toMatchObject([
        { toolName: 'delete_elements', input: { elementIds: cards.map((c) => c.id) } },
      ])
      expect(result.elements).toEqual({})
      expect(result.transactions).toHaveLength(1)
    },
  )

  it.each([
    '请删除选中的元素，并补齐连线',
    '清除所选节点并补充连线。',
    '请清空全部元素和连线',
    '请删除所选的卡片，并补齐连线',
    '请删除选中的元素，接着补齐连线',
    '移除当前选中的节点随后补充连线',
  ])('%s 不扩大到选区外，提及优先', async (message) => {
    const { cards, edges } = flow(4)
    const items = [...cards, ...edges]
    const selected = await run(message, items, ['card0'])
    expect(selected.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['card0'] } },
    ])
    expect(selected.elements).toEqual(byId([...cards.slice(1), ...edges.slice(1)]))
    const mentioned = await run('针对元素 矩形「步骤3」：' + message, items, ['card0'], ['card3'])
    expect(mentioned.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['card3'] } },
    ])
    expect(mentioned.elements).toEqual(byId([...cards.slice(0, 3), ...edges.slice(0, 2)]))
    if (message.includes('补')) expect(selected.text).toContain('未执行补线')
  })

  it('没有选区时要求用户选中目标，不顺带补线', async () => {
    const { cards } = flow(3)
    const result = await run('请删除选中的元素，并补齐连线', cards)
    expect(result.calls).toEqual([])
    expect(result.text).toContain('待删除元素')
    expect(result.transactions).toHaveLength(0)
    expect(result.elements).toEqual(byId(cards))
  })

  it('清除重复节点并补充连线仍由体检流程处理', async () => {
    const { cards, edges } = flow(4)
    const items = [...cards.map((card) => ({ ...card, text: '相同的步骤' })), edges[0]!]
    const result = await run('清除重复节点并补充连线', items)
    const names = result.calls.map((c) => c.toolName)
    expect(names[0]).toBe('inspect_canvas')
    expect(names).toContain('connect_elements')
    expect(names).toContain('update_elements')
    expect(names).not.toContain('delete_elements')
    const nodes = Object.values(result.elements).filter((item) => item.type === 'shape')
    expect(nodes).toHaveLength(4)
    expect(new Set(nodes.map((item) => item.text)).size).toBe(4)
  })

  it.each([
    '请删除选中的元素，并补齐连线吗？',
    '请不要删除选中的元素，并补齐连线',
    '删除选中的红色连线，并补齐连线',
    '删除两条连线，并补齐连线',
    '清除重复节点并补充连线，保留最后一条',
    '不要清除重复节点并补充连线',
    '清空全部元素和连线吗？',
    '清空全部元素和两条连线',
    '删除所有节点和连线，保留第一张卡片',
    '只删除所有节点之间的连线',
    '删除选中的元素对应的连线，并补齐连线',
  ])('%s 不执行删除、补线或自动修复', async (message) => {
    const { cards, edges } = flow(3)
    const items = [...cards, edges[0]!]
    for (const scope of [[], ['card0', 'edge0']]) {
      const result = await run(message, items, scope)
      expect(result.calls).toEqual([])
      expect(result.elements).toEqual(byId(items))
      expect(result.transactions).toHaveLength(0)
    }
  })
})

it.each([
  ['重复节点', '请删除选中的元素，并补齐连线', 'card0'],
  ['变更汇报', '请清空全部元素和连线', 'card0'],
  ['体检', '清空连线', 'edge0'],
  ['汇报', '清空连线', 'edge0'],
  ['体检', '删除选中的元素', 'card0'],
])('提及名称「%s」不会把「%s」改成体检或历史总结', async (label, instruction, target) => {
  const { cards, edges } = flow(4)
  const result = await run(
    '针对元素 「' + label + '」：' + instruction,
    [...cards, ...edges],
    ['card2'],
    [target],
  )
  expect(result.calls).toMatchObject([
    { toolName: 'delete_elements', input: { elementIds: [target] } },
  ])
  expect(result.elements).toEqual(
    byId([...(target === 'card0' ? cards.slice(1) : cards), ...edges.slice(1)]),
  )
})

it.each([
  '针对元素 矩形「风险：等待复查」：',
  '针对元素 矩形「TODO: 体检」：',
  '针对元素 矩形「重复：删除连线」、矩形「处理: 变更」：',
])('标题内冒号不改变指令边界 %s', async (prefix) => {
  const { cards, edges } = flow(4)
  const result = await run(
    prefix + '请删除选中的元素，并补齐连线',
    [...cards, ...edges],
    ['card0'],
    ['card1'],
  )
  expect(result.calls).toMatchObject([
    { toolName: 'delete_elements', input: { elementIds: ['card1'] } },
  ])
  expect(result.elements).toEqual(byId([cards[0]!, ...cards.slice(2), edges[2]!]))
})

it('含有冒号和清空意图的标题不触发删除', async () => {
  const { cards, edges } = flow(3)
  const items = [...cards, ...edges]
  const result = await run(
    '针对元素 矩形「操作：清空全部元素和连线」：请介绍这些元素',
    items,
    ['card1'],
    ['card0'],
  )
  expect(result.calls.filter((c) => c.toolName === 'delete_elements')).toHaveLength(0)
  expect(result.transactions).toHaveLength(0)
  expect(result.elements).toEqual(byId(items))
})

describe('图名和后续操作不扩大删除范围', () => {
  const { cards, edges } = flow(3)
  const items = [...cards, ...edges]
  it.each([
    ['请查找账号删除的路线图中的风险', '风险'],
    ['请查找订单取消的路线图中的连线', '连线'],
    ['请不要生成路线图，搜索 步骤三', '步骤三'],
  ])('%s 仅检索', async (message, query) => {
    const result = await run(message, items, ['card0'])
    expect(result.calls).toMatchObject([{ toolName: 'search_elements', input: { query } }])
    expect(result.transactions).toHaveLength(0)
  })
  it.each(['请解释账号删除的路线图', '请不要生成路线图，请解释这些元素'])(
    '%s 只读',
    async (message) => {
      const result = await run(message, items, ['card0'])
      expect(result.text).toContain('步骤0')
      expect(result.calls).toEqual([])
    },
  )
  it.each([
    '先别画数据清除的时间线，删除左边第二个节点',
    '请不要生成路线图，删除选中的节点',
    '删除前边第二个节点；',
    '删除左上角的节点.',
    '删除中间的节点，',
    '删除所选的这些卡片，接着补齐连线',
  ])('%s 仅提交选中节点', async (message) => {
    const result = await run(message, items, ['card0'])
    expect(result.calls).toMatchObject([
      { toolName: 'delete_elements', input: { elementIds: ['card0'] } },
    ])
    expect(result.elements).toEqual(byId([cards[1]!, cards[2]!, edges[1]!]))
  })
  it.each([
    '做一下删除时间线标签',
    '做删除时间线的标签',
    '删除所选的图片，接着补齐连线',
    '请不要生成路线图，不要删除选中的节点',
  ])('%s 不写入', async (message) => {
    const result = await run(message, items, ['card0'])
    expect(result.calls).toEqual([])
    expect(result.elements).toEqual(byId(items))
  })
  it('所选文本框与补线分开处理', async () => {
    const title = buildTextElement({ x: 0, y: 0 }, '标题')
    const result = await run('请删除所选的文本框，随后补充连线', [...items, title], [title.id])
    expect(result.text).toContain('未执行补线')
    expect(result.elements).toEqual(byId(items))
  })
})

it.each(['edge2', ''])('重试时仍只删除原提及的连线，忽略新提及 %s', async (nextId) => {
  const { cards, edges } = flow(4)
  const store = createCanvasStore({
    ...createEmptyCanvasDocument(),
    elements: byId([...cards, ...edges]),
  })
  store.setSelection(['card0', 'edge0'])
  let ids = ['edge1']
  const { panelDeps } = createAppAssembly(store, { getMentionedIds: () => ids })
  const calls: ToolCall[] = []
  const harness = new AgentHarness({
    ...panelDeps,
    executeTool: async (call, ep) => {
      calls.push(call)
      if (calls.length === 1)
        return {
          ok: false,
          code: 'execution_failed',
          message: '模拟首次失败',
          toolName: call.toolName,
          callId: call.callId,
        }
      return panelDeps.executeTool(call, ep)
    },
  })
  const started: ToolCall[] = []
  for await (const event of harness.send('针对元素 连线：删除选中的连线')) {
    if (event.kind === 'tool-started') started.push(event.call)
  }
  expect(store.getSnapshot().transactions).toHaveLength(0)
  ids = nextId ? [nextId] : []
  for await (const event of harness.retry()!) {
    if (event.kind === 'tool-started') started.push(event.call)
  }
  expect(started).toEqual(calls)
  expect(calls.map((c) => c.input.elementIds)).toEqual([['edge1'], ['edge1']])
  expect(store.getDocument().elements).toEqual(byId([...cards, edges[0]!, edges[2]!]))
})
