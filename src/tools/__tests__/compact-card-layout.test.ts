import { expect, it } from 'vitest'
import { createAppAssembly } from '../../app/assembly'
import { fitViewportToContent, unionBoxes } from '../../app/viewportFit'
import { overlaps } from '../../canvas/layout/spatial'
import { createCanvasStore } from '../../canvas/store'
import type { CanvasElement } from '../../shared/element'

function cards(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    tempId: `tmp-card-${i}`,
    kind: 'shape',
    text: `任务 ${i + 1}`,
    size: { width: 220, height: 110 },
  }))
}

function edge(from: number, to: number) {
  return {
    tempId: `tmp-link-${from}-${to}`,
    kind: 'connector',
    fromTempId: `tmp-card-${from}`,
    toTempId: `tmp-card-${to}`,
  }
}

async function create(layout: string, elements: unknown[], columns?: number) {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const input = { layout, elements, ...(columns === undefined ? {} : { columns }) }
  const call = { toolName: 'create_elements', callId: 'create', input }
  const dry = await panelDeps.dryRunTool!(call, 'ep')
  if (dry.kind === 'error') throw new Error(dry.error.message)
  expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
  const result = await panelDeps.executeTool(call, 'ep')
  if (!result.ok) throw new Error(result.message)
  const all = Object.values(store.getDocument().elements)
  const nodes = all.filter((el) => el.type !== 'connector')
  const preview = dry.plan.creates.filter((item) => item.type !== 'connector')
  expect(nodes.map((n) => n.position)).toEqual(preview.map((n) => n.data?.position))
  expect(nodes.map((n) => n.size)).toEqual(preview.map((n) => n.data?.size))
  for (const [i, node] of nodes.entries()) {
    expect(nodes.slice(i + 1).filter((other) => overlaps(node, other))).toEqual([])
  }
  return { store, panelDeps, nodes, edges: all.filter((n) => n.type === 'connector') }
}

function checkFit(nodes: CanvasElement[]) {
  const contentBox = unionBoxes(nodes.map((n) => ({ ...n.position, ...n.size })))!
  const safeArea = { x: 0, y: 0, width: 1000, height: 650 }
  const fit = fitViewportToContent({
    layout: {
      stageRect: safeArea,
      paddingTop: 0,
      paddingBottom: 0,
      canvasOrigin: { x: 0, y: 0 },
      transformOrigin: { x: 600, y: 400 },
    },
    safeArea,
    canvasSize: { width: 1200, height: 800 },
    minScale: 0.05,
    maxScale: 2,
    contentBox,
  })
  expect(contentBox.width / contentBox.height).toBeGreaterThanOrEqual(0.45)
  expect(contentBox.width / contentBox.height).toBeLessThanOrEqual(2.6)
  expect(fit?.scale).toBeGreaterThanOrEqual(0.38)
  expect(new Set(nodes.map((n) => n.position.x)).size).toBeGreaterThan(1)
  expect(new Set(nodes.map((n) => n.position.y)).size).toBeGreaterThan(1)
}

it.each(['grid', 'layered-tb', 'layered-lr'])('%s 中清单及看板折行', async (layout) => {
  for (const count of [7, 11, 30]) {
    const { nodes } = await create(layout, cards(count))
    checkFit(nodes)
  }
})

it.each(['roadmap', 'layered-lr', 'layered-tb'])('%s 中行程转折保持连接顺序', async (layout) => {
  const links = layout === 'roadmap' ? [] : Array.from({ length: 10 }, (_, i) => edge(i, i + 1))
  const { nodes, edges } = await create(layout, [...cards(11), ...links])
  checkFit(nodes)
  expect(edges).toHaveLength(10)
  for (const [i, link] of edges.entries()) {
    const from = nodes[i]!
    const to = nodes[i + 1]!
    expect(link.fromId).toBe(from.id)
    expect(link.toId).toBe(to.id)
    const dx = to.position.x - from.position.x
    const dy = to.position.y - from.position.y
    expect(dx === 0).not.toBe(dy === 0)
    expect(link.fromAnchor).toBe(dx ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top')
  }
})

it('短路线保留逐项批注，过宽路线折行并按路径方向连接', async () => {
  const notes = cards(5).map((card, i) => ({ ...card, kind: 'text', tempId: 'tmp-note-' + i }))
  const short = await create('roadmap', [title, ...cards(5), ...notes])
  const milestones = short.nodes.slice(1, 6)
  expect(new Set(milestones.map((n) => n.position.y)).size).toBe(1)
  milestones.forEach((node, i) => {
    const note = short.nodes[6 + i]!
    expect(note.position.x).toBe(node.position.x)
    expect(note.position.y < node.position.y).toBe(i % 2 === 0)
  })
  const wide = cards(5).map((card) => ({ ...card, size: { width: 720, height: 110 } }))
  const { nodes, edges } = await create('roadmap', wide)
  expect(new Set(nodes.map((node) => node.position.y)).size).toBeGreaterThan(1)
  expect(nodes.every((node) => node.size.width === 720)).toBe(true)
  expect(edges).toHaveLength(4)
  for (const [i, link] of edges.entries()) {
    const from = nodes[i]!
    const to = nodes[i + 1]!
    expect(link.fromId).toBe(from.id)
    expect(link.toId).toBe(to.id)
    if (to.position.y > from.position.y) {
      expect(to.position.x).toEqual(from.position.x)
      expect(link).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
    }
  }
})

it('宽副标题独立于五个里程碑，分批追加分区和提醒后仍能适应画布', async () => {
  const headings = [520, 760, 300].map((width, i) => ({
    kind: 'text',
    tempId: 'tmp-heading-' + i,
    text: '阶段说明' + i,
    size: { width, height: 40 },
    position: { x: 0, y: i * 50 },
  }))
  const milestones = cards(5).map((card, i) => ({
    ...card,
    position: { x: 0, y: 150 + i * 94 },
    size: { width: 300, height: 74 },
  }))
  const { nodes, panelDeps, store } = await create('roadmap', [...headings, ...milestones])
  expect(nodes[1]!.size.width).toBe(760)
  for (const node of nodes.slice(3)) {
    expect(node.size.width).toBe(300)
    expect(node.position.y).toBeGreaterThan(nodes[2]!.position.y + nodes[2]!.size.height)
  }
  const sections = (groups: number, count: number) =>
    Array.from({ length: groups }, (_, group) => [
      { kind: 'text', tempId: 'tmp-label-' + group, text: '分区' + group },
      ...cards(count).map((card, i) => ({
        ...card,
        tempId: 'tmp-item-' + group + '-' + i,
        size: { width: 272, height: 60 },
      })),
    ]).flat()
  // 模型的手写批次中仍有底部卡片，追加网格需为这些卡片保留原位。
  const existing = [
    {
      kind: 'shape',
      text: '已有事项',
      tempId: 'tmp-old',
      position: { x: 400, y: 1248 },
      size: { width: 420, height: 44 },
    },
  ]
  for (const [episode, input] of [
    ['old', { layout: 'none', elements: existing }],
    ['checklist', { layout: 'grid', elements: sections(4, 5) }],
    ['reminders', { layout: 'grid', elements: sections(2, 3) }],
  ] as const) {
    const before = store.getDocument().elements
    const call = { toolName: 'create_elements', callId: episode, input }
    const dry = await panelDeps.dryRunTool!(call, episode)
    if (dry.kind === 'error') throw new Error(dry.error.message)
    const result = await panelDeps.executeTool(call, episode)
    if (!result.ok) throw new Error(result.message)
    const after = store.getDocument().elements
    for (const old of Object.values(before)) expect(after[old.id]).toEqual(old)
    expect(result.affectedIds.map((id) => after[id]!.position)).toEqual(
      dry.plan.creates.map((n) => n.data?.position),
    )
    const visible = Object.values(after).filter((n) => n.type !== 'connector')
    for (const [i, node] of visible.entries())
      expect(visible.slice(i + 1).filter((other) => overlaps(node, other))).toEqual([])
    if (input.layout === 'grid') checkFit(visible)
  }
})

it('四级目标树保留父子次序和根节点空间', async () => {
  const links = Array.from({ length: 39 }, (_, i) => edge(Math.floor(i / 3), i + 1))
  const { nodes, edges } = await create('layered-tb', [...cards(40), ...links])
  checkFit(nodes)
  for (const link of edges) {
    const from = nodes.find((n) => n.id === link.fromId)!
    const to = nodes.find((n) => n.id === link.toId)!
    expect(to.position.y).toBeGreaterThanOrEqual(from.position.y + from.size.height + 16)
  }
})

const title = { kind: 'text', tempId: 'tmp-title', text: '本周重点', style: { fontSize: 24 } }

it.each(['shape', 'text'])('周会提示独占顶部，四列 %s 表头与每行待办对应', async (kind) => {
  const headers = ['责任人', '待办事项', '截止时间', '状态'].map((text, i) => ({
    tempId: `tmp-h-${i}`,
    kind,
    text,
  }))
  const { nodes } = await create(
    'grid',
    [title, ...headers, ...cards(20)],
    kind === 'shape' ? 4 : undefined,
  )
  const [banner, ...cells] = nodes
  const center = (n: CanvasElement) => n.position.x + n.size.width / 2
  for (const [i, cell] of cells.entries()) {
    expect(cell.position.y).toBeGreaterThanOrEqual(banner!.position.y + banner!.size.height + 16)
    expect(Math.abs(center(cell) - center(cells[i % 4]!))).toBeLessThanOrEqual(0.5)
  }
  expect(new Set(cells.map((n) => n.position.y)).size).toBe(6)
})

it('七天四时段泳道保持星期与行头对齐，长活动换行后仍可适应视口', async () => {
  const days = Array.from('一二三四五六日', (day) => ({
    kind: 'text',
    tempId: 'tmp-day-' + day,
    text: '周' + day,
  }))
  const activities = Array.from({ length: 32 }, (_, index) => ({
    kind: 'shape',
    tempId: 'tmp-slot-' + index,
    text:
      index % 8 === 0
        ? '18:30–19:30 下班与晚饭'
        : '到家先冲澡静音 15 分钟，准备快手晚饭，留出自己的休息时间',
  }))
  const { nodes } = await create('swimlane', [...days, ...activities])
  checkFit(nodes)
  for (let row = 0; row < 4; row++) {
    const label = nodes[7 + row * 8]!
    for (let day = 0; day < 7; day++) {
      const cell = nodes[8 + row * 8 + day]!
      expect(cell.position.x).toBe(nodes[day]!.position.x)
      expect(cell.position.y).toBe(label.position.y)
      expect(cell.position.x - label.position.x - label.size.width).toBeGreaterThanOrEqual(16)
    }
  }
})

it('分镜矩阵：提示、时间、左侧行头与 25 个内容格无交叠', async () => {
  const times = Array.from({ length: 5 }, (_, i) => ({
    kind: 'text',
    tempId: `tmp-time-${i}`,
    text: `${i * 12} 至 ${(i + 1) * 12} 秒`,
  }))
  const { nodes } = await create('swimlane', [title, ...times, ...cards(30)])
  for (let row = 0; row < 5; row++) {
    const label = nodes[6 + row * 6]!
    for (let col = 0; col < 5; col++) {
      const head = nodes[col + 1]!
      const cell = nodes[7 + row * 6 + col]!
      expect(cell.position.x).toBe(head.position.x)
      expect(cell.position.y).toBe(label.position.y)
      expect(cell.position.x - label.position.x - label.size.width).toBeGreaterThanOrEqual(16)
      expect(cell.position.y - head.position.y - head.size.height).toBeGreaterThanOrEqual(16)
    }
  }
})

it.each([0, 2.5, 5])('非法列数 %s 在试算和提交时均被拒绝', async (columns) => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const input = { layout: 'grid', columns, elements: [title, ...cards(4)] }
  const call = { toolName: 'create_elements', callId: 'invalid', input }
  expect(await panelDeps.dryRunTool!(call, 'ep')).toMatchObject({ kind: 'error' })
  expect(await panelDeps.executeTool(call, 'ep')).toMatchObject({ ok: false, path: '/columns' })
  expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
})

it('场景 07：移动标题时回传原尺寸，主副标题保留 12px 间距', async () => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const headings = [
    { id: 'title', text: '工作台', size: { width: 760, height: 40 }, style: { fontSize: 26 } },
    { id: 'subtitle', text: '协作流程', size: { width: 820, height: 28 }, style: { fontSize: 15 } },
  ]
  store.applyTransaction({
    id: 'headings',
    episode: 'seed',
    actorId: 'user',
    origin: 'user',
    hlc: { physical: 1, counter: 0 },
    operations: headings.map((heading, i) => ({
      kind: 'create',
      element: { ...heading, type: 'text', position: { x: 100, y: 52 * i } },
    })),
  })
  const updates = headings.map(({ id, ...data }, i) => ({
    elementId: id,
    ...data,
    position: { x: 100, y: 800 + 52 * i },
  }))
  const call = { toolName: 'update_elements', callId: 'move', input: { updates } }
  const dry = await panelDeps.dryRunTool!(call, 'ep')
  if (dry.kind !== 'plan') throw new Error(dry.error.message)
  expect((await panelDeps.executeTool(call, 'ep')).ok).toBe(true)
  for (const { elementId, size, position } of updates) {
    expect(dry.plan.updates.find((item) => item.id === elementId)?.data).toMatchObject({
      size,
      position,
    })
    expect(store.getDocument().elements[elementId]).toMatchObject({ size, position })
  }
})

it.each(['shape', 'text'])('菜谱更新时 %s 保持窄卡片宽度并容纳全部步骤', async (kind) => {
  const size = { width: 140, height: 54 }
  const position = { x: 72, y: 86 }
  const { nodes, panelDeps, store } = await create('none', [
    { kind, tempId: 'tmp-four', text: '慢炖', size, position },
  ])
  const elementId = nodes[0]!.id
  const text = '第四步：砂锅慢炖\n加入番茄和牛腩\n放入土豆和调料\n转小火，盖盖慢炖约 90 分钟'
  const call = {
    toolName: 'update_elements',
    callId: 'update',
    input: { updates: [{ elementId, text }] },
  }
  const dry = await panelDeps.dryRunTool!(call, 'ep')
  if (dry.kind === 'error') throw new Error(dry.error.message)
  expect(nodes[0]!.position).toEqual(position)
  expect((await panelDeps.executeTool(call, 'ep')).ok).toBe(true)
  const card = store.getDocument().elements[elementId]!
  expect(card).toMatchObject({ text, size: dry.plan.updates[0]!.data?.size })
  expect(card.size.width).toBe(140)
  expect(card.size.height).toBeGreaterThanOrEqual(5 * 14 * 1.35 + 20)
})
