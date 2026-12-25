import { describe, expect, it } from 'vitest'
import { partitionTitleBox } from '../../canvas/layout/partitionGrid'
import { overlaps } from '../../canvas/layout/spatial'
import { spatialWarnings } from '../insights/spatialWarnings'
import {
  buildConnectorElement,
  buildUserCreateTransaction,
} from '../../canvas/interactions/userTransactions'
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

  it.each([
    ['layered-lr', 20],
    ['layered-tb', 20],
    ['layered-lr', 200],
    ['layered-tb', 200],
    ['layered-lr', 310],
    ['layered-tb', 310],
  ] as const)('%s 固定标题 x=%i 贴近安全区底部时先留出 24px 再向下扩展', async (layout, titleX) => {
    const a = shape('a', 20, 700)
    const b = shape('b', 600, 700)
    const title = shape('title', titleX, 640)
    const edge = buildConnectorElement(a, b, 'auto', 'auto')
    const { registry, store, ctx } = setup([a, b, title, edge])
    const request = call(layout, { elementIds: ['a', 'b'] })
    const before = store.getDocument()
    const preview = await registry.dryRun(request, ctx)
    expect(store.getDocument()).toBe(before)
    if (preview.kind !== 'plan') throw new Error('应允许标题下方扩展')
    const result = await registry.execute(request, ctx)
    if (!result.ok) throw new Error(result.message)
    const { elements } = store.getDocument()
    const positions =
      layout === 'layered-lr'
        ? [
            { x: 232, y: 724 },
            { x: 388, y: 724 },
          ]
        : [
            { x: 310, y: 724 },
            { x: 310, y: 840 },
          ]
    expect(preview.plan.updates.map((item) => item.data?.position)).toEqual(positions)
    expect(elements).toEqual({
      ...before.elements,
      a: { ...a, position: positions[0] },
      b: { ...b, position: positions[1] },
    })
    expect(await registry.execute(request, ctx)).toMatchObject({ ok: true, affectedIds: [] })
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it.each(['layered-lr', 'layered-tb'])(
    '%s 下方固定行净空与安全起点冲突时整笔拒绝，远处独立卡片不占用当前行',
    async (layout) => {
      const a = shape('a', 20, 20)
      const b = shape('b', 600, 20)
      const edge = buildConnectorElement(a, b, 'auto', 'auto')
      const request = call(layout, { elementIds: ['a', 'b'] })
      const footer = shape('footer', 300, 162)
      const { registry, store, ctx } = setup([a, b, edge, footer])
      const before = store.getDocument()
      const preview = await registry.dryRun(request, ctx)
      const result = await registry.execute(request, ctx)
      expect(result).toMatchObject({
        ok: false,
        path: '/elementIds',
        message: expect.stringContaining('留白'),
      })
      expect(preview).toEqual({ kind: 'error', error: result })
      expect(store.getDocument()).toBe(before)
      const other = setup([a, b, edge, shape('remote', 4000, 162)])
      expect(await other.registry.execute(request, other.ctx)).toMatchObject({ ok: true })
      expect(other.store.getDocument().elements.a!.position.y).toBe(96)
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
      for (const [axis, arrowStart] of [
        [240, false],
        [240, true],
        [1600, false],
        [1600, true],
      ] as const) {
        const other = card('external', axis, 950)
        const link = {
          ...buildConnectorElement(nodes.at(-1)!, other, 'auto', 'auto'),
          style: { arrowStart, arrowEnd: !arrowStart },
        }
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

  it.each(['layered-lr', 'layered-tb'])(
    '%s 跨选区依赖原本同层时要求正向，旧文档省略 arrowEnd 仍按有向边处理',
    async (layout) => {
      const horizontal = layout === 'layered-lr'
      const card = (id: string, axis: number, cross: number) =>
        horizontal ? shape(id, axis, cross) : shape(id, cross, axis)
      const axis = horizontal ? 256 : 216
      const b = card('b', axis, 300)
      const other = card('outside', axis, 900)
      const request = call(layout, { elementIds: ['a', 'b'] })
      for (const { start, style, allowed } of [
        { start: 100, style: {}, allowed: false },
        { start: 100, style: { arrowEnd: false }, allowed: true },
        { start: 0, style: {}, allowed: true },
      ]) {
        const a = card('a', start, 100)
        const link = { ...buildConnectorElement(b, other, 'auto', 'auto'), style }
        const { registry, store, ctx } = setup([
          a,
          b,
          other,
          buildConnectorElement(a, b, 'auto', 'auto'),
          link,
        ])
        const before = store.getDocument()
        const preview = await registry.dryRun(request, ctx)
        const result = await registry.execute(request, ctx)
        expect(result.ok).toBe(allowed)
        if (!allowed) {
          expect(result).toMatchObject({
            path: '/elementIds',
            message: expect.stringContaining(link.id),
          })
          expect(preview).toEqual({ kind: 'error', error: result })
          expect(store.getDocument()).toBe(before)
        } else {
          expect(preview.kind).toBe('plan')
          expect(store.getDocument().elements[link.id]).toEqual(link)
        }
      }
    },
  )

  it.each([
    { label: '重新提交', x: 170, arrow: 'end', allowed: true },
    { label: '重新提交', x: 170, arrow: 'missing', allowed: false },
    { label: 'Retry', x: 170, arrow: 'start', allowed: true },
    { label: '提交', x: 170, arrow: 'end', allowed: false },
    { label: '重新提交', x: 220, arrow: 'end', allowed: false },
  ])('仅真正反向且可达的重试边豁免跨选区方向判定 %j', async ({ label, x, arrow, allowed }) => {
    const a = shape('a', 100, 100),
      b = shape('b', 100, 260),
      external = shape('other', x, 520)
    const links = [
      buildConnectorElement(a, b, 'auto', 'auto'),
      buildConnectorElement(b, external, 'auto', 'auto', label),
    ]
    // 仅起点箭头也可提供 external → a → b 的前向路径。
    if (arrow === 'end') links.push(buildConnectorElement(external, a, 'auto', 'auto'))
    if (arrow === 'start')
      links.push({
        ...buildConnectorElement(a, external, 'auto', 'auto'),
        style: { arrowStart: true, arrowEnd: false },
      })
    const { registry, store, ctx } = setup([a, b, external, ...links])
    const before = store.getDocument()
    const request = call('layered-lr', { elementIds: ['a', 'b'] })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(preview.kind).toBe(allowed ? 'plan' : 'error')
    expect(result.ok).toBe(allowed)
    if (!allowed) {
      expect(result).toMatchObject({
        path: '/elementIds',
        message: expect.stringContaining('跨选区'),
      })
      expect(preview).toEqual({ kind: 'error', error: result })
      expect(store.getDocument()).toBe(before)
    }
    for (const link of links) expect(store.getDocument().elements[link.id]).toEqual(link)
  })

  it.each([
    ['layered-lr', '路径'],
    ['layered-lr', '标签'],
    ['layered-tb', '路径'],
    ['layered-tb', '标签'],
  ])('%s 预览后加入场景成员，跨选区边的%s穿卡则拒绝写入', async (layout, blocked) => {
    const horizontal = layout === 'layered-lr'
    const square = (id: string, axis: number, cross: number) => ({
      ...(horizontal ? shape(id, axis, cross) : shape(id, cross, axis)),
      size: { width: 100, height: 100 },
    })
    const a = square('a', 20, 100)
    const b = square('b', 600, 300)
    const scene: CanvasElement = {
      id: 'timeline',
      type: 'scene',
      template: 'timeline',
      title: '时间线',
      spec: { template: 'timeline' },
      position: { x: 0, y: 0 },
      size: { width: 1200, height: 1200 },
      style: {},
    }
    const other = { ...square('outside', 1000, 200), sceneId: scene.id }
    const link = {
      ...buildConnectorElement(
        b,
        other,
        horizontal ? 'right' : 'bottom',
        horizontal ? 'left' : 'top',
        blocked === '标签' ? '交付' : '',
      ),
      sceneId: scene.id,
    }
    const { registry, store, ctx } = setup([
      a,
      b,
      scene,
      other,
      buildConnectorElement(a, b, 'auto', 'auto'),
      link,
    ])
    const request = call(layout, { elementIds: ['a', 'b'] })
    expect((await registry.dryRun(request, ctx)).kind).toBe('plan')
    // 重排后的直线中点为 (744,250) 或 (250,744)。标签用例仅挡住上侧或左侧文字。
    const card = {
      ...square('card', 738, blocked === '标签' ? 232 : 244),
      sceneId: scene.id,
      size: { width: 12, height: 12 },
    }
    store.applyTransaction(buildUserCreateTransaction([card]))
    const before = store.getDocument()
    const result = await registry.execute(request, ctx)
    expect(result).toMatchObject({
      ok: false,
      path: '/elementIds',
      message: expect.stringContaining(link.id),
    })
    expect(await registry.dryRun(request, ctx)).toEqual({ kind: 'error', error: result })
    expect(store.getDocument()).toBe(before)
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

  it.each(['layered-lr', 'layered-tb'])(
    '%s 按反向箭头排出 A 到 B 到 C，保留端点和锚点',
    async (layout) => {
      const horizontal = layout === 'layered-lr'
      const axis = horizontal ? 'x' : 'y'
      const a = shape('a', 440, 440)
      const b = shape('b', 240, 240)
      const c = shape('c', 40, 40)
      const ab = {
        ...buildConnectorElement(
          b,
          a,
          horizontal ? 'left' : 'top',
          horizontal ? 'right' : 'bottom',
        ),
        style: { arrowStart: true, arrowEnd: false },
      }
      const bc = buildConnectorElement(b, c, 'auto', 'auto')
      const { registry, store, ctx } = setup([a, b, c, ab, bc])
      const request = call(layout, { elementIds: ['b', 'c', 'a'] })
      const preview = await registry.dryRun(request, ctx)
      if (preview.kind !== 'plan') throw new Error('仅起点有箭头的边应可分层')
      const result = await registry.execute(request, ctx)
      if (!result.ok) throw new Error(result.message)
      const { elements } = store.getDocument()
      for (const update of preview.plan.updates)
        expect(elements[update.id]!.position).toEqual(update.data?.position)
      expect(elements.a!.position[axis]).toBeLessThan(elements.b!.position[axis])
      expect(elements.b!.position[axis]).toBeLessThan(elements.c!.position[axis])
      expect(elements[ab.id]).toEqual(ab)
      expect(elements[bc.id]).toEqual(bc)
      expect(await registry.execute(request, ctx)).toMatchObject({ ok: true, affectedIds: [] })
    },
  )

  it.each(['环路', '孤立节点', '双向边', '无向边', '其他卡片'])(
    '分层重排遇到%s时预览与执行同时拒绝',
    async (reason) => {
      const a = shape('a', 0, 100)
      const b = shape('b', 600, 100)
      const ab = buildConnectorElement(a, b, 'auto', 'auto')
      const seed: CanvasElement[] = [a, b]
      if (reason !== '孤立节点') seed.push(ab)
      if (reason === '环路') seed.push(buildConnectorElement(b, a, 'auto', 'auto'))
      if (reason === '双向边') seed[2] = { ...ab, style: { arrowStart: true, arrowEnd: true } }
      if (reason === '无向边') seed[2] = { ...ab, style: { arrowEnd: false } }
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

  it.each(['row', 'column', 'grid'])('%s 局部整理不得覆盖未选卡片', async (layout) => {
    const a = shape('a', 100, 100)
    const b = shape('b', 120, 100)
    const fixed = layout === 'column' ? shape('c', 550, 338) : shape('c', 482, 386)
    const { registry, store, ctx } = setup([a, b, fixed])
    const before = store.getDocument()
    const request = call(layout, { elementIds: ['a', 'b'], gap: 36 })
    const preview = await registry.dryRun(request, ctx)
    const result = await registry.execute(request, ctx)
    expect(result).toMatchObject({
      ok: false,
      path: '/elementIds',
      message: expect.stringContaining('未选'),
    })
    expect(preview).toEqual({ kind: 'error', error: result })
    expect(store.getDocument()).toBe(before)
  })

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

  it('layered-tb 重排同步刷新过期反向显式锚点与连线包围盒，二次执行幂等', async () => {
    const decision: CanvasElement = {
      id: 'decision',
      type: 'shape',
      shapeKind: 'diamond',
      position: { x: 400, y: 200 },
      size: { width: 242, height: 116 },
      text: '满足发布标准吗？',
      style: {},
    }
    const passBox: CanvasElement = {
      id: 'pass',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 100, y: 200 },
      size: { width: 261, height: 46 },
      text: '达标',
      style: {},
    }
    const failBox: CanvasElement = {
      id: 'fail',
      type: 'shape',
      shapeKind: 'rectangle',
      position: { x: 700, y: 200 },
      size: { width: 272, height: 46 },
      text: '未达标',
      style: {},
    }
    // 模拟在横向初排时写入的显式 right->left 与 top->bottom 锚点以及过期包围盒
    const edgeFail = {
      ...buildConnectorElement(decision, failBox, 'right', 'left', '未达标'),
      id: 'edge-fail',
      position: { x: 736, y: 2563 },
      size: { width: 10, height: 10 },
    }
    const edgePass = {
      ...buildConnectorElement(decision, passBox, 'top', 'bottom', '达标'),
      id: 'edge-pass',
      position: { x: 120, y: 2563 },
      size: { width: 10, height: 10 },
    }
    const { registry, store, ctx } = setup([decision, passBox, failBox, edgeFail, edgePass])
    const request = call('layered-tb', { elementIds: ['decision', 'pass', 'fail'] })
    const preview = await registry.dryRun(request, ctx)
    if (preview.kind !== 'plan') throw new Error('layered-tb 预览失败')
    expect(preview.plan.updates.some((u) => u.id === 'edge-fail')).toBe(true)
    expect(preview.plan.updates.some((u) => u.id === 'edge-pass')).toBe(true)

    const result = await registry.execute(request, ctx)
    if (!result.ok) throw new Error(result.message)
    const { elements } = store.getDocument()
    const updatedFail = elements['edge-fail']!
    const updatedPass = elements['edge-pass']!
    expect(updatedFail).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
    expect(updatedPass).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
    // 过期坐标 (736, 2563) 已被新端点投影包围盒替换
    expect(updatedFail.position.y).toBeLessThan(1000)
    expect(updatedPass.position.y).toBeLessThan(1000)
    expect(spatialWarnings(store.getDocument())).toEqual([])

    const again = await registry.execute(request, ctx)
    expect(again).toMatchObject({ ok: true, affectedIds: [] })
  })

  it('grid 重排同样刷新因新布局导致反向的显式连线锚点与包围盒', async () => {
    const a = { ...shape('a', 100, 100), size: { width: 220, height: 60 } }
    const b = { ...shape('b', 100, 260), size: { width: 220, height: 60 } }
    const edge = {
      ...buildConnectorElement(a, b, 'bottom', 'top'),
      id: 'edge-ab',
      position: { x: 0, y: 2500 },
      size: { width: 1, height: 1 },
    }
    const { registry, store, ctx } = setup([a, b, edge])
    // 强制 2 列排成同一行，原 bottom->top 变为不匹配，自动刷新为 right->left
    const result = await registry.execute(
      call('grid', { elementIds: ['a', 'b'], columns: 2, gap: 40 }),
      ctx,
    )
    if (!result.ok) throw new Error(result.message)
    const updated = store.getDocument().elements['edge-ab']!
    expect(updated).toMatchObject({ fromAnchor: 'right', toAnchor: 'left' })
    expect(updated.position.y).toBeLessThan(500)
  })

  it('带环多节点流程使用自适应 flow-grid 整理时，保留统一显式流向轴锚点', async () => {
    const nodes = Array.from({ length: 6 }, (_, i) => ({
      ...shape('step-' + i, 100 + i * 10, 100 + i * 10),
      size: { width: 180, height: 100 },
    }))
    const pairs: readonly [number, number][] = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 1],
      [4, 5],
    ]
    const edges = pairs.map(([from, to], idx) => ({
      ...buildConnectorElement(nodes[from]!, nodes[to]!, 'bottom', 'top', `分支${idx}`),
      id: `edge-${idx}`,
    }))
    const { registry, store, ctx } = setup([...nodes, ...edges])
    const result = await registry.execute(
      call('grid', { elementIds: nodes.map((n) => n.id), gap: 72 }),
      ctx,
    )
    if (!result.ok) throw new Error(result.message)
    for (const edge of edges) {
      const stored = store.getDocument().elements[edge.id]!
      expect(stored).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
    }
  })
})
