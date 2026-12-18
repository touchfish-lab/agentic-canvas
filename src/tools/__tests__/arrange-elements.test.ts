import { describe, expect, it } from 'vitest'
import { partitionTitleBox } from '../../canvas/layout/partitionGrid'
import { overlaps } from '../../canvas/layout/spatial'
import { buildConnectorElement } from '../../canvas/interactions/userTransactions'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { CanvasElement } from '../../shared/element'

function shape(id: string, x: number, y: number): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y },
    size: { width: 100, height: 60 },
    text: id,
    style: {},
  }
}

function setup(seed?: CanvasElement[]): {
  registry: ReturnType<typeof createBuiltinToolRegistry>
  store: ReturnType<typeof createCanvasStore>
  ctx: ToolExecutionContext
} {
  const store = createCanvasStore()
  const elements = seed ?? [
    shape('a', 20, 20),
    shape('b', 400, 20),
    shape('c', 20, 300),
    shape('d', 400, 300),
  ]
  store.applyTransaction({
    id: 'tx-arrange',
    origin: 'user',
    actorId: 'user',
    episode: 'ep-arrange',
    hlc: { physical: Date.now(), counter: 1 },
    operations: elements.map((element) => ({ kind: 'create', element })),
  })
  const port: ToolStorePort = {
    apply: (transaction) => store.applyTransaction(transaction),
    getDocument: () => store.getDocument(),
  }
  return {
    registry: createBuiltinToolRegistry(),
    store,
    ctx: {
      actorId: 'agent-arrange',
      episode: 'ep-arrange',
      store: port,
      tempIds: createTempIdScope(() => `id-${Math.random()}`),
    },
  }
}

const call = (layout: string, extra: Record<string, unknown> = {}) => ({
  callId: 'arrange-1',
  toolName: 'arrange_elements',
  input: { elementIds: ['a', 'b', 'c', 'd'], layout, ...extra },
})

describe('arrange_elements', () => {
  it.each(['layered-lr', 'layered-tb'])('%s 修正 KV 旁路逆向，保留原端点和标题', async (layout) => {
    const nodes = [
      shape('投影', 120, 240),
      shape('注意力', 320, 240),
      shape('输出', 520, 240),
      shape('缓存', 560, 100),
    ]
    const title = shape('标题', 320, 0)
    const edges = [
      buildConnectorElement(nodes[0]!, nodes[1]!, 'auto', 'auto'),
      buildConnectorElement(nodes[1]!, nodes[2]!, 'auto', 'auto'),
      buildConnectorElement(nodes[0]!, nodes[3]!, 'auto', 'auto'),
      buildConnectorElement(nodes[3]!, nodes[1]!, 'auto', 'auto'),
    ]
    const { registry, store, ctx } = setup([...nodes, ...edges, title])
    const request = call(layout, { elementIds: nodes.map((n) => n.id) })
    const before = store.getDocument()
    const preview = await registry.dryRun(request, ctx)
    expect(store.getDocument()).toBe(before)
    if (preview.kind !== 'plan') throw new Error('应当能重排有向分支')
    const result = await registry.execute(request, ctx)
    if (!result.ok) throw new Error(result.message)
    const { elements } = store.getDocument()
    expect(result.transaction?.operations).toHaveLength(preview.plan.updates.length)
    for (const update of preview.plan.updates)
      expect(elements[update.id]).toEqual({ ...before.elements[update.id], ...update.data })
    expect(elements[title.id]).toEqual(title)
    const axis = layout === 'layered-lr' ? 'x' : 'y'
    for (const edge of edges) {
      expect(elements[edge.id]).toEqual(edge)
      expect(elements[edge.toId]!.position[axis]).toBeGreaterThan(
        elements[edge.fromId]!.position[axis],
      )
    }
    expect(result.output).toMatchObject({ layoutWarnings: [] })
    const next = await registry.execute(request, ctx)
    expect(next).toMatchObject({ ok: true, affectedIds: [] })
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it.each(['layered-lr', 'layered-tb'])(
    '%s 长链自安全区向右或向下扩张，保持主轴方向',
    async (layout) => {
      const nodes = Array.from({ length: 16 }, (_, i) => ({
        ...shape('card-' + i, 20, i * 96),
        size: { width: 240, height: 64 },
      }))
      const edges = nodes
        .slice(1)
        .map((n, i) => buildConnectorElement(nodes[i]!, n, 'auto', 'auto'))
      const { registry, store, ctx } = setup([...nodes, ...edges])
      const request = call(layout, { elementIds: nodes.map((n) => n.id) })
      const result = await registry.execute(request, ctx)
      if (!result.ok) throw new Error(result.message)
      const { elements } = store.getDocument()
      const axis = layout === 'layered-lr' ? 'x' : 'y'
      for (const { id } of nodes) {
        const { position: p, size } = elements[id]!
        expect(p.x).toBeGreaterThanOrEqual(64)
        expect(p.y).toBeGreaterThanOrEqual(96)
        if (axis === 'x') expect(p.y + size.height).toBeLessThanOrEqual(736)
        else expect(p.x + size.width).toBeLessThanOrEqual(1136)
      }
      for (const edge of edges) {
        const a = elements[edge.fromId]!
        const b = elements[edge.toId]!
        expect(b.position[axis]).toBeGreaterThan(
          a.position[axis] + (axis === 'x' ? a.size.width : a.size.height),
        )
      }
      const next = await registry.execute(request, ctx)
      expect(next).toMatchObject({ ok: true, affectedIds: [] })
    },
  )

  it.each(['layered-lr', 'layered-tb'])(
    '%s 跨选区边翻转时拒绝，外部卡片在下游时可正常排版',
    async (layout) => {
      const horizontal = layout === 'layered-lr'
      const card = (id: string, axis: number, cross: number) =>
        horizontal ? shape(id, axis, cross) : shape(id, cross, axis)
      const nodes = Array.from({ length: 6 }, (_, i) => card('f' + i, 100, 100 + i * 128))
      const edges = nodes
        .slice(1)
        .map((n, i) => buildConnectorElement(nodes[i]!, n, 'auto', 'auto'))
      const request = call(layout, { elementIds: nodes.map((n) => n.id) })
      for (const axis of [240, 1600]) {
        const other = card('external', axis, 950)
        const link = buildConnectorElement(nodes.at(-1)!, other, 'auto', 'auto')
        const { registry, store, ctx } = setup([...nodes, other, ...edges, link])
        const before = store.getDocument()
        const dry = await registry.dryRun(request, ctx)
        const result = await registry.execute(request, ctx)
        if (axis === 240) {
          expect(result).toMatchObject({
            ok: false,
            path: '/elementIds',
            message: expect.stringContaining('跨选区'),
          })
          expect(dry).toEqual({ kind: 'error', error: result })
          expect(store.getDocument()).toBe(before)
        } else {
          if (!result.ok) throw new Error(result.message)
          expect(dry.kind).toBe('plan')
          expect(store.getDocument().elements[link.id]).toEqual(link)
          expect(store.getDocument().elements[other.id]).toEqual(other)
        }
      }
    },
  )

  it.each([true, false])('跨选区重试边按实际回路判定，前向路径存在=%s', async (connected) => {
    const a = shape('a', 100, 100),
      b = shape('b', 100, 260),
      external = shape('other', 170, 520)
    const links = [
      buildConnectorElement(a, b, 'auto', 'auto'),
      buildConnectorElement(b, external, 'auto', 'auto', '重新提交'),
    ]
    if (connected) links.push(buildConnectorElement(external, a, 'auto', 'auto'))
    const { registry, store, ctx } = setup([a, b, external, ...links])
    const before = store.getDocument()
    const request = call('layered-lr', { elementIds: ['a', 'b'] })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(preview.kind).toBe(connected ? 'plan' : 'error')
    expect(result.ok).toBe(connected)
    if (!connected) expect(store.getDocument()).toBe(before)
    for (const link of links) expect(store.getDocument().elements[link.id]).toEqual(link)
  })

  it.each([{ gap: 24 }, { columns: 2 }, { gap: 0 }])(
    '分层参数冲突统一定位到 /layout，拒绝 %j',
    async (extra) => {
      const { registry, store, ctx } = setup()
      const before = store.getDocument()
      const input = call('layered-tb', extra)
      const dry = await registry.dryRun(input, ctx)
      const result = await registry.execute(input, ctx)
      expect(result).toMatchObject({ ok: false, path: '/layout' })
      expect(dry).toEqual({ kind: 'error', error: result })
      expect(store.getDocument()).toBe(before)
    },
  )

  it('分层避开真实场景卡片，忽略不绘制的 scene 句柄', async () => {
    const a = shape('a', 0, 100),
      b = shape('b', 600, 100)
    const handle: CanvasElement = {
      type: 'scene',
      template: 'timeline',
      style: {},
      spec: { template: 'timeline' },
      title: '时间线',
      id: 'scene',
      position: { x: 0, y: 0 },
      size: { width: 1100, height: 550 },
    }
    const request = call('layered-lr', { elementIds: ['a', 'b'] })
    for (const blocked of [false, true]) {
      const member = { ...shape('child', blocked ? 220 : 920, 100), sceneId: handle.id }
      const { registry, store, ctx } = setup([
        a,
        b,
        handle,
        member,
        buildConnectorElement(a, b, 'auto', 'auto'),
      ])
      const before = store.getDocument()
      const dry = await registry.dryRun(request, ctx)
      const result = await registry.execute(request, ctx)
      expect(dry.kind).toBe(blocked ? 'error' : 'plan')
      expect(result.ok).toBe(!blocked)
      if (blocked) expect(store.getDocument()).toBe(before)
      expect(store.getDocument().elements[member.id]).toEqual(member)
      expect(store.getDocument().elements[handle.id]).toEqual(handle)
    }
  })

  it.each(['环路', '孤立节点', '双向边', '其他卡片'])(
    '分层重排遇到%s时预览与执行同时拒绝',
    async (reason) => {
      const a = shape('a', 0, 100)
      const b = shape('b', 600, 100)
      const ab = buildConnectorElement(a, b, 'auto', 'auto')
      const seed: CanvasElement[] = [a, b]
      if (reason !== '孤立节点') seed.push(ab)
      if (reason === '环路') seed.push(buildConnectorElement(b, a, 'auto', 'auto'))
      if (reason === '双向边') seed[2] = { ...ab, style: { arrowStart: true, arrowEnd: true } }
      if (reason === '其他卡片') seed.push(shape('障碍', 220, 100))
      const { registry, store, ctx } = setup(seed)
      const before = store.getDocument()
      const request = call('layered-lr', { elementIds: ['a', 'b'] })
      const preview = await registry.dryRun(request, ctx)
      const result = await registry.execute(request, ctx)
      expect(result).toMatchObject({ ok: false, path: '/elementIds' })
      expect(preview).toEqual({ kind: 'error', error: result })
      expect(store.getDocument()).toBe(before)
    },
  )

  it('2x2 grid 产生不重叠位置且一条事务', async () => {
    const { registry, store, ctx } = setup()
    const result = await registry.execute(call('grid', { columns: 2, gap: 24 }), ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.transaction?.operations).toHaveLength(4)
    const elements = Object.values(store.getDocument().elements)
    for (const element of elements) {
      expect(element.position.x).toBeGreaterThanOrEqual(64)
      expect(element.position.y).toBeGreaterThanOrEqual(96)
    }
    for (let i = 0; i < elements.length; i += 1) {
      for (let j = i + 1; j < elements.length; j += 1) {
        const a = elements[i]!
        const b = elements[j]!
        const overlap =
          a.position.x < b.position.x + b.size.width &&
          a.position.x + a.size.width > b.position.x &&
          a.position.y < b.position.y + b.size.height &&
          a.position.y + a.size.height > b.position.y
        expect(overlap).toBe(false)
      }
    }
  })

  it.each([
    [300, 84],
    [180, 100],
    [84, 240],
  ] as const)('按真实尺寸为 8 张 %i×%i 流程卡选择默认网格，保持显式列数', async (width, height) => {
    const nodes = Array.from({ length: 8 }, (_, i) => ({
      ...shape('s' + i, i * 10, i * 10),
      size: { width, height },
    }))
    const edges = nodes.slice(1).map((n, i) => buildConnectorElement(nodes[i]!, n, 'auto', 'auto'))
    const { registry, store, ctx } = setup([...nodes, ...edges])
    const elementIds = nodes.map((n) => n.id)
    const result = await registry.execute(call('grid', { elementIds, gap: 36 }), ctx)
    expect(result.ok).toBe(true)
    const positions = () => elementIds.map((id) => store.getDocument().elements[id]!.position)
    const span = (key: 'x' | 'y') => {
      const coords = positions().map((p) => p[key])
      return Math.max(...coords) - Math.min(...coords)
    }
    const ratio = (span('x') + width) / (span('y') + height)
    expect(ratio).toBeGreaterThanOrEqual(0.6)
    expect(ratio).toBeLessThanOrEqual(2.4)
    await registry.execute(call('grid', { elementIds, columns: 4 }), ctx)
    expect(new Set(positions().map((p) => p.x)).size).toBe(4)
  })

  it('末行卡片比最高的卡片矮时按实际外沿判断比例', async () => {
    const sizes = [
      [208, 99],
      [285, 100],
      [213, 90],
      [243, 84],
      [258, 89],
      [300, 88],
      [228, 87],
      [207, 89],
    ] as const
    const nodes = sizes.map(([width, height], i) => ({
      ...shape('s' + i, 0, i * 10),
      size: { width, height },
    }))
    const edges = nodes.slice(1).map((n, i) => buildConnectorElement(nodes[i]!, n, 'auto', 'auto'))
    const { registry, store, ctx } = setup([...nodes, ...edges])
    const elementIds = nodes.map((n) => n.id)
    await registry.execute(call('grid', { elementIds, gap: 72 }), ctx)
    const arranged = elementIds.map((id) => store.getDocument().elements[id]!)
    const extent = (key: 'x' | 'y', size: 'width' | 'height') =>
      Math.max(...arranged.map((n) => n.position[key] + n.size[size])) -
      Math.min(...arranged.map((n) => n.position[key]))
    const ratio = extent('x', 'width') / extent('y', 'height')
    expect(ratio).toBeGreaterThanOrEqual(0.6)
    expect(ratio).toBeLessThanOrEqual(2.4)
  })

  it('row 排列保持 y 对齐; dryRun 不写 store', async () => {
    const { registry, store, ctx } = setup()
    const before = store.getDocument()
    const dry = await registry.dryRun(call('row'), ctx)
    expect(dry.kind).toBe('plan')
    if (dry.kind === 'plan') expect(dry.plan.updates).toHaveLength(4)
    expect(store.getDocument()).toBe(before)
    const result = await registry.execute(call('row'), ctx)
    expect(result.ok).toBe(true)
    const ys = Object.values(store.getDocument().elements).map((element) => element.position.y)
    expect(new Set(ys).size).toBe(1)
  })

  it('超大或大批量元素突破 1200×800 限制时随无限画布自然向外延展排布而不报错拒绝', async () => {
    const { registry, store, ctx } = setup()
    const huge = { ...shape('huge', 0, 0), size: { width: 1200, height: 800 } }
    store.applyTransaction({
      id: 'tx-huge',
      origin: 'user',
      actorId: 'user',
      episode: 'ep-arrange',
      hlc: { physical: Date.now(), counter: 2 },
      operations: [
        { kind: 'create', element: huge },
        { kind: 'create', element: shape('other', 0, 0) },
      ],
    })
    const result = await registry.execute(
      {
        callId: 'arrange-huge',
        toolName: 'arrange_elements',
        input: { elementIds: ['huge', 'other'], layout: 'row', gap: 28 },
      },
      ctx,
    )
    expect(result.ok).toBe(true)
    const doc = store.getDocument().elements
    expect(doc.huge!.position.x).toBe(64)
    expect(doc.other!.position.x).toBe(64 + 1200 + 28)
  })

  it('默认网格为后加底框保留完整侧栏，重排后说明仍能显示', async () => {
    const frame = {
      ...shape('frame', 0, 0),
      size: { width: 520, height: 300 },
      text: '长期迁移风险\n先双写再切换\n确认索引容量\n抽样校验读写',
    }
    const { registry, store, ctx } = setup([frame, shape('a', 292, 4), shape('b', 368, 214)])
    const title = () =>
      partitionTitleBox(frame, frame.text, 14, Object.values(store.getDocument().elements))
    const original = title()
    if (!original) throw new Error('缺少侧栏说明')
    expect(original.x + original.width).toBe(292)
    const grid = call('grid', { elementIds: ['a', 'b'] })
    const preview = await registry.dryRun(grid, ctx)
    if (preview.kind !== 'plan') throw new Error('未生成重排预览')
    const result = await registry.execute(grid, ctx)
    expect(result).toMatchObject({ ok: true })
    expect(preview.plan.updates.length).toBeGreaterThan(0)
    const updated = title()
    if (!updated) throw new Error('重排后说明被挤占')
    expect(updated.side).toBe('left')
    for (const id of ['a', 'b']) {
      const card = store.getDocument().elements[id]!
      expect(card.position.x).toBeGreaterThanOrEqual(original.x + original.width)
      expect(overlaps({ position: original, size: original }, card)).toBe(false)
      expect(overlaps({ position: updated, size: updated }, card)).toBe(false)
      expect(preview.plan.updates.find((n) => n.id === id)?.data?.position).toEqual(card.position)
    }
  })

  it.each(['空间不足', '未选中便签占位'])(
    '分区%s时预览与执行都保留原位，不写空事务',
    async (reason) => {
      const frame = {
        ...shape('frame', 0, 0),
        size: {
          width: reason === '空间不足' ? 140 : 300,
          height: reason === '空间不足' ? 120 : 400,
        },
      }
      const { registry, store, ctx } = setup([
        frame,
        shape('a', 20, 20),
        shape('b', 36, 56),
        ...(reason === '空间不足' ? [] : [shape('fixed', 40, 44)]),
      ])
      const before = store.getDocument()
      const grid = call('grid', { elementIds: ['a', 'b'] })
      const dry = await registry.dryRun(grid, ctx)
      expect(dry).toMatchObject({ kind: 'plan', plan: { updates: [] } })
      const result = await registry.execute(grid, ctx)
      expect(result).toMatchObject({ ok: true, affectedIds: [] })
      expect(store.getDocument()).toBe(before)

      const explicit = await registry.execute(
        call('grid', { elementIds: ['a', 'b'], columns: 1 }),
        ctx,
      )
      expect(explicit).toMatchObject({ ok: true, affectedIds: ['a', 'b'] })
      const { a, b } = store.getDocument().elements
      expect(a!.position.x).toBe(b!.position.x)
      expect(a!.position.y + a!.size.height).toBeLessThan(b!.position.y)
    },
  )

  it('connector/scene 或缺失 ID 被拒绝', async () => {
    const { registry, ctx } = setup()
    const result = await registry.execute(
      { ...call('grid'), input: { elementIds: ['a', 'missing'], layout: 'grid' } },
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('invalid_params')
    const badLayout = await registry.execute(call('diagonal'), ctx)
    expect(badLayout.ok).toBe(false)
  })
})
