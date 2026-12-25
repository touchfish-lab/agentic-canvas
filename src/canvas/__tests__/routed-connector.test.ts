import { collectContentBox, computeCanvasSurfaceBounds } from '../canvasBounds'
import { spatialWarnings } from '../../tools/insights/spatialWarnings'
import { createEmptyCanvasDocument } from '../../shared/element'
import { computeConnectorPathPoints } from '../../shared/geometry'
import { expect, it } from 'vitest'
import type { ShapeElement, ConnectorElement } from '../../shared/element'
import { buildShapeElement, buildConnectorElement } from '../interactions/userTransactions'
import { findConnectorAtPoint } from '../interactions/connectorEditing'
import { routeEdge, crosses, overlaps, segmentCrossesShape } from '../layout/spatial'
import {
  connectorLabelBox,
  polylineMidpoint,
  resolveConnectorPath,
} from '../renderer/connectorPath'

function card(id: string, x: number, y: number): ShapeElement {
  return { ...buildShapeElement({ x, y }, 'rectangle', id), id }
}
function edge(id: string, from: ShapeElement, to: ShapeElement, text: string): ConnectorElement {
  return { ...buildConnectorElement(from, to, 'auto', 'auto', text), id }
}

it('短边与斜向错位时，单向及双向线均避开卡片并为标签留出独立空间', () => {
  const a = card('a', 100, 100)
  for (const vertical of [true, false]) {
    for (const gap of [16, 24, 40, 80, 120, 192, 256]) {
      for (const offset of [0, 12, 36, 50, 80, 130, 200, 300]) {
        const b = card(
          'b',
          100 + (vertical ? offset : 140 + gap),
          100 + (vertical ? 80 + gap : offset),
        )
        const e = edge('e', a, b, '批准后继续处理')
        const f = edge('f', b, a, '驳回后退回审批处')
        for (const edges of [[e], [e, f]]) {
          const labels: Pick<ShapeElement, 'position' | 'size'>[] = []
          const map = { a, b, ...Object.fromEntries(edges.map((c) => [c.id, c])) }
          for (const c of edges) {
            const ctx = JSON.stringify({ vertical, gap, offset, edge: c.id, count: edges.length })
            const points = routeEdge(c, map)
            const { mid } = resolveConnectorPath(c, points)
            const { x, y, width, height } = connectorLabelBox(mid, c.text!)
            const label = { position: { x, y }, size: { width, height } }
            for (const node of [a, b]) {
              expect(
                points.slice(1).some((p, i) => crosses(points[i]!, p, node)),
                ctx,
              ).toBe(false)
              expect(overlaps(label, node), ctx).toBe(false)
            }
            expect(
              labels.some((p) => overlaps(label, p)),
              ctx,
            ).toBe(false)
            labels.push(label)
          }
        }
      }
    }
  }
})

it('平滑线只因真实曲线受阻而绕行，空白处双击回退区与曲线一致', () => {
  const a = card('a', 0, 0)
  const b = card('b', 740, 400)
  const c = {
    ...buildConnectorElement(a, b, 'right', 'left'),
    id: 'c',
    style: { pathStyle: 'bezier' as const },
  }
  // 两端 (140,40) 与 (740,440)，控制点为 (260,40)、(620,440)。
  // t=0.25 处为 (267.5,102.5)，正交路径此处仍在 y=40。
  const point = { x: 267.5, y: 102.5 }
  const obstacle = { ...card('n', 247, 82), size: { width: 40, height: 40 } }
  const obstructed = { a, b, c, n: obstacle }
  const clear = { a, b, c, n: { ...obstacle, position: { x: 247, y: 20 } } }
  const path = routeEdge(c, obstructed)
  expect(resolveConnectorPath(c, path).isBezier).toBe(false)
  expect(path.slice(1).some((p, i) => crosses(path[i]!, p, obstacle))).toBe(false)
  expect(resolveConnectorPath(c, routeEdge(c, clear)).isBezier).toBe(true)
  expect(findConnectorAtPoint(clear, [c], point)?.id).toBe('c')
  expect(findConnectorAtPoint({ a, b, c }, [c], { x: 267.5, y: 40 })).toBeNull()
})

it('错位卡片只剩同侧走廊时，反向边另选外层，长短标签不会叠在一起', () => {
  const a = { ...card('a', 80, 120), size: { width: 178, height: 165 } }
  const b = { ...card('b', 279, 38), size: { width: 107, height: 65 } }
  const e = edge('e', a, b, '是')
  const f = edge('f', b, a, '审批失败后退回上级重新核验资料')
  const map = { a, b, e, f }
  const positions = [e, f].map((c) => resolveConnectorPath(c, routeEdge(c, map)).mid)
  expect(Math.abs(positions[0]!.y - positions[1]!.y)).toBeGreaterThanOrEqual(20)
})

it('贴着卡片外沿的浮点误差不算穿过，真实穿过仍检出', () => {
  const n = { ...card('n', 260, -107), size: { width: 143, height: 116 } }
  const start = { x: 125, y: 9 - Number.EPSILON * 32 }
  expect(crosses(start, { x: 281, y: start.y }, n)).toBe(false)
  expect(crosses(start, { x: 281, y: 8.9 }, n)).toBe(true)
})

it.each([false, true])('多折路径延续双向分道，转置=%s', (transpose) => {
  function node(id: string, x: number, y: number) {
    const result = card(id, x, y)
    return transpose
      ? { ...result, position: { x: y, y: x }, size: { width: 80, height: 140 } }
      : result
  }
  const a = node('a', 0, 160)
  const c = node('c', 600, 160)
  const obstacles = [node('middle', 300, 160), node('up', 40, 72), node('down', 40, 248)]
  const ac = edge('ac', a, c, '写入')
  const ca = edge('ca', c, a, '读出')
  const nodes = [a, c, ...obstacles]
  const map = Object.fromEntries([...nodes, ac, ca].map((n) => [n.id, n]))
  const axis = transpose ? 'x' : 'y'
  const centers = [ac, ca].map((line) => {
    const path = routeEdge(line, map)
    expect(path.length).toBeGreaterThan(4)
    const { mid } = resolveConnectorPath(line, path)
    const { x, y, width, height } = connectorLabelBox(mid, line.text!)
    const label = { position: { x, y }, size: { width, height } }
    for (const n of nodes) {
      expect(path.slice(1).some((p, i) => crosses(path[i]!, p, n))).toBe(false)
      expect(overlaps(label, n)).toBe(false)
    }
    return mid[axis]
  })
  expect(Math.min(...centers)).toBeLessThan(160)
  expect(Math.max(...centers)).toBeGreaterThan(240)
  expect(spatialWarnings({ ...createEmptyCanvasDocument(), elements: map })).toEqual([])
})

it.each([false, true])('两端错位时双向边不共用中段，转置=%s', (transpose) => {
  const along = transpose ? 'y' : 'x'
  const normal = transpose ? 'x' : 'y'
  function node(id: string, x: number, y: number) {
    const result = card(id, x, y)
    return transpose
      ? { ...result, position: { x: y, y: x }, size: { width: 80, height: 140 } }
      : result
  }
  for (let end = 160; end <= 360; end += 20) {
    for (let middle = 140; middle <= 280; middle += 20) {
      const a = node('a', 0, 160)
      const c = node('c', 600, end)
      const nodes = [a, c, node('middle', 240, middle), node('up', 40, 72), node('down', 40, 248)]
      const ac = edge('ac', a, c, '写入')
      const ca = edge('ca', c, a, '读出')
      for (const pair of [
        [ac, ca],
        [ca, ac],
      ] as const) {
        const ctx = JSON.stringify({ end, middle, first: pair[0].id })
        const map = Object.fromEntries([...nodes, ...pair].map((n) => [n.id, n]))
        function geometry(line: ConnectorElement) {
          const path = routeEdge(line, map)
          const { mid } = resolveConnectorPath(line, path)
          const { x, y, width, height } = connectorLabelBox(mid, line.text!)
          const label = { position: { x, y }, size: { width, height } }
          expect(
            nodes.some(
              (n) => overlaps(label, n) || path.slice(1).some((p, i) => crosses(path[i]!, p, n)),
            ),
            ctx,
          ).toBe(false)
          // 逐段检查穿过障碍物所在区域的实际路径，不能仅靠沿线移走文字通过断言。
          const lanes = path.slice(1).flatMap((q, i) => {
            const p = path[i]!
            if (p[normal] !== q[normal]) return []
            const left = Math.max(240, Math.min(p[along], q[along]))
            const right = Math.min(380, Math.max(p[along], q[along]))
            return left < right ? [{ left, right, value: p[normal] }] : []
          })
          return { label, lanes, center: polylineMidpoint(path)[normal] }
        }
        const first = geometry(pair[0])
        const second = geometry(pair[1])
        expect(Math.abs(first.center - second.center), ctx).toBeGreaterThanOrEqual(16)
        expect(overlaps(first.label, second.label), ctx).toBe(false)
        expect(
          first.lanes.some((a) =>
            second.lanes.some((b) => a.value === b.value && a.left < b.right && b.left < a.right),
          ),
          ctx,
        ).toBe(false)
        if (end === 280 && middle === 180) {
          expect(first.center, ctx).toBeLessThan(180)
          expect(second.center, ctx).toBeGreaterThan(260)
          expect(spatialWarnings({ ...createEmptyCanvasDocument(), elements: map }), ctx).toEqual(
            [],
          )
        }
      }
    }
  }
})

it('交叉分支按图元顺序避让标签，反向读取和移动后的新快照均使用真实路径', () => {
  const a = card('a', 0, 200)
  const b = card('b', 640, 200)
  const c = card('c', 320, 0)
  const d = card('d', 320, 400)
  const h = edge('h', a, b, '需要审批')
  const v = edge('v', c, d, '再次校验')
  const map = { a, b, c, d, h, v }
  const geom = (conn: ConnectorElement, doc = map) =>
    resolveConnectorPath(conn, routeEdge(conn, doc))
  const vertical = geom(v)
  const horizontal = geom(h)
  expect(horizontal.mid.y).toBe(240)
  expect(vertical.mid.x).toBe(390)
  expect(Math.abs(vertical.mid.x - horizontal.mid.x)).toBeGreaterThanOrEqual(32)
  const labels = [horizontal, vertical].map((g) => {
    const { x, y, width, height } = connectorLabelBox(g.mid, '再次校验')
    return { position: { x, y }, size: { width, height } }
  })
  expect(overlaps(labels[0]!, labels[1]!)).toBe(false)
  expect(geom(v, { ...map })).toEqual(vertical)
  const shifted = { ...map, a: card('a', 0, 300), b: card('b', 640, 300) }
  expect(geom(v, shifted).mid).toEqual({ x: 390, y: 240 })
  expect(geom(v).d).toEqual(geom(v, shifted).d)
})

it.each([false, true])('相向锚点在短引线后绕开中间卡，原直线空白段不命中，纵向=%s', (vertical) => {
  const nodes = [0, 260, 520].map((n, i) => card('n' + i, vertical ? 100 : n, vertical ? n : 100))
  const e = buildConnectorElement(
    nodes[0]!,
    nodes[2]!,
    vertical ? 'bottom' : 'right',
    vertical ? 'top' : 'left',
    '通过',
  )
  const map = Object.fromEntries([...nodes, e].map((n) => [n.id, n]))
  const points = routeEdge(e, map)
  const axis = vertical ? 'y' : 'x'
  const normal = vertical ? 'x' : 'y'
  for (const [a, b, sign] of [
    [points[0]!, points[1]!, 1],
    [points.at(-1)!, points.at(-2)!, -1],
  ] as const) {
    expect((b[axis] - a[axis]) * sign).toBe(24)
    expect(b[normal]).toBe(a[normal])
    expect(findConnectorAtPoint(map, [e], { ...a, [axis]: a[axis] + sign * 56 })).toBeNull()
  }
  const { mid } = resolveConnectorPath(e, points)
  expect(findConnectorAtPoint(map, [e], mid)).toBe(e)
})

it('先为短分支留位置，再沿长线调整标签，避免夹在卡片之间的文字叠压', () => {
  const a = card('a', 0, 180),
    b = card('b', 240, 180)
  const c = card('c', 120, 0),
    d = card('d', 120, 348)
  const v = edge('v', c, d, '无效')
  const h = edge('h', a, b, '低风险')
  const map = { a, b, c, d, v, h }
  const boxes = [v, h].map((line) => {
    const { mid } = resolveConnectorPath(line, routeEdge(line, map))
    const { x, y, width, height } = connectorLabelBox(mid, line.text!)
    return { position: { x, y }, size: { width, height } }
  })
  expect(overlaps(boxes[0]!, boxes[1]!)).toBe(false)
  for (const box of boxes) for (const n of [a, b, c, d]) expect(overlaps(box, n)).toBe(false)
})

it('无标签边逆序读取时优先绕开窄通道右侧的障碍', () => {
  const a = card('a', 80, 320)
  const b = card('b', 500, 0)
  const c = card('c', 500, 140)
  const block = { ...card('block', 370, 230), size: { width: 20, height: 80 } }
  const ac = buildConnectorElement(a, c, 'right', 'left')
  const ab = buildConnectorElement(a, b, 'right', 'left')
  const map = { a, b, c, block, ab, ac }
  const second = routeEdge(ac, map)
  const first = routeEdge(ab, map)
  expect(
    second.some((point, index) => index > 0 && crosses(second[index - 1]!, point, block)),
  ).toBe(false)
  expect(first[2]!.x - second[2]!.x).toBeGreaterThanOrEqual(12)
  expect(findConnectorAtPoint(map, [ab, ac], { x: second[2]!.x, y: 260 })?.id).toBe(ac.id)
})

it.each([false, true])('六状态十条跃迁的同侧进出线分轨，转置=%s', (transpose) => {
  const nodes = [
    [80, 500],
    [360, 500],
    [360, 700],
    [800, 80],
    [800, 220],
    [800, 360],
  ].map(([x, y], i) => {
    const node = card('S' + (i + 1), x!, y!)
    return transpose
      ? { ...node, position: { x: y!, y: x! }, size: { width: 80, height: 140 } }
      : node
  })
  const transitions = [
    [1, 2],
    [2, 3],
    [3, 2],
    [2, 4],
    [4, 5],
    [5, 6],
    [5, 2],
    [2, 6],
    [3, 1],
    [6, 3],
  ] as const
  const edges = transitions.map(([from, to], index) => {
    const id = 'T' + (index + 1)
    const link = edge(id, nodes[from - 1]!, nodes[to - 1]!, id + ' 状态跃迁')
    if (![4, 7, 8].includes(index + 1)) return link
    const outward = transpose ? 'bottom' : 'right'
    const inward = transpose ? 'top' : 'left'
    return {
      ...link,
      fromAnchor: from === 2 ? outward : inward,
      toAnchor: to === 2 ? outward : inward,
      style: { strokeStyle: 'dashed' },
    } as ConnectorElement
  })
  const map = Object.fromEntries([...nodes, ...edges].map((item) => [item.id, item]))
  const geometry = edges.map((line) => {
    const path = routeEdge(line, map)
    const { mid } = resolveConnectorPath(line, path)
    const { x, y, width, height } = connectorLabelBox(mid, line.text!)
    return { line, path, label: { position: { x, y }, size: { width, height } } }
  })
  const along = transpose ? 'x' : 'y'
  const normal = transpose ? 'y' : 'x'
  const channels = geometry
    .filter(({ line }) => ['T4', 'T7', 'T8'].includes(line.id))
    .map(({ path }) => {
      // 三条线都穿过 S2 和 S6 之间的空白带，量取实际穿越该区域的平行线段。
      const segment = path.slice(1).find((point, index) => {
        const previous = path[index]!
        return (
          point[normal] === previous[normal] &&
          Math.min(point[along], previous[along]) < 460 &&
          Math.max(point[along], previous[along]) > 460
        )
      })
      expect(segment).toBeDefined()
      return segment![normal]
    })
    .sort((a, b) => a - b)
  expect(channels[1]! - channels[0]!).toBeGreaterThanOrEqual(12)
  expect(channels[2]! - channels[1]!).toBeGreaterThanOrEqual(12)
  for (const [i, { path, label, line }] of geometry.entries()) {
    for (const node of nodes) {
      expect(
        path.slice(1).some((point, index) => crosses(path[index]!, point, node)),
        line.id,
      ).toBe(false)
      expect(overlaps(label, node), line.id).toBe(false)
    }
    for (const earlier of geometry.slice(0, i)) {
      expect(overlaps(label, earlier.label), line.id + '/' + earlier.line.id).toBe(false)
    }
  }
})

it('超长条件标签的内容范围、画板和远近景几何命中保持一致', () => {
  const a = card('a', 0, 40)
  const b = card('b', 0, 420)
  const text = '需要申请人重新上传个人身份证件与授权文件后进行人工审核'
  const line = edge('ab', a, b, text)
  const map = { a, b, line }
  const { mid } = resolveConnectorPath(line, routeEdge(line, map))
  const box = connectorLabelBox(mid, text)
  expect(box.width).toBe(text.length * 12 + 16)
  expect(connectorLabelBox(mid, 'a'.repeat(text.length)).width).toBeLessThan(box.width)
  const elements = [a, b, line]
  const surface = computeCanvasSurfaceBounds(elements)
  const content = collectContentBox(elements)!
  expect(content.x).toBe(box.x)
  expect(content.width).toBe(box.width)
  expect(surface.x).toBeLessThan(box.x)
  expect(surface.x + surface.width).toBeGreaterThan(box.x + box.width)
  for (const x of [box.x + 4, box.x + box.width - 4]) {
    const point = { x, y: box.y + box.height / 2 }
    expect(findConnectorAtPoint(map, [line], point)?.id).toBe('ab')
    expect(findConnectorAtPoint(map, [line], point, 10, false)).toBeNull()
  }
})

it('跨域容器中的组织树连线保留锚点语义并避开非端点卡片', () => {
  const frame = (id: string, x: number, width: number): ShapeElement => ({
    ...card(id, x, 0),
    size: { width, height: 300 },
    style: { fill: '#f8fafc', stroke: '#cbd5e1' },
  })
  const leftFrame = frame('left-domain', 0, 280)
  const rightFrame = frame('right-domain', 520, 280)
  const ceo = card('ceo', 100, 36)
  const product = card('product', 24, 146)
  const platform = card('platform', 164, 146)
  const service = card('service', 544, 146)
  const database = card('database', 684, 146)
  const unrelated = { ...card('unrelated', 352, 30), size: { width: 92, height: 72 } }
  const edges = [
    edge('ceo-product', ceo, product, '产品团队'),
    edge('ceo-platform', ceo, platform, '平台团队'),
    edge('platform-service', platform, service, '跨域协作'),
    edge('service-database', service, database, '数据负责'),
    edge('service-platform', service, platform, '故障反馈'),
  ]
  const nodes = [leftFrame, rightFrame, ceo, product, platform, service, database, unrelated]
  const map = Object.fromEntries([...nodes, ...edges].map((item) => [item.id, item]))

  for (const link of edges) {
    const path = routeEdge(link, map)
    const expected = computeConnectorPathPoints(
      map[link.fromId]!,
      map[link.toId]!,
      link.fromAnchor,
      link.toAnchor,
    )
    expect(path[0], link.id).toEqual(expected[0])
    expect(path.at(-1), link.id).toEqual(expected.at(-1))
    const labelGeometry = resolveConnectorPath(link, path)
    const labelBox = connectorLabelBox(labelGeometry.mid, link.text!)
    const label = { position: { x: labelBox.x, y: labelBox.y }, size: labelBox }
    const endpoints = new Set([link.fromId, link.toId])
    for (const node of nodes) {
      if (node.type === 'shape' && (node.id === leftFrame.id || node.id === rightFrame.id)) continue
      if (endpoints.has(node.id)) continue
      expect(
        path.slice(1).some((point, index) => crosses(path[index]!, point, node)),
        link.id,
      ).toBe(false)
      expect(overlaps(label, node), link.id).toBe(false)
    }
  }
})

it('密集分层图中的直连与回边不穿过非端点节点且标签互不遮挡', () => {
  const nodes = [
    card('root', 320, 0),
    card('left', 0, 150),
    card('center-left', 220, 150),
    card('center-right', 420, 150),
    card('right', 640, 150),
    card('leaf-left', 100, 320),
    card('leaf-center', 320, 320),
    card('leaf-right', 540, 320),
  ]
  const transitions = [
    ['root', 'left'],
    ['root', 'center-left'],
    ['root', 'center-right'],
    ['root', 'right'],
    ['left', 'leaf-left'],
    ['center-left', 'leaf-left'],
    ['center-left', 'leaf-center'],
    ['center-right', 'leaf-center'],
    ['center-right', 'leaf-right'],
    ['right', 'leaf-right'],
    ['leaf-right', 'root'],
    ['leaf-center', 'center-left'],
  ] as const
  const edges = transitions.map(([from, to], index) =>
    edge(
      `dense-${index}`,
      nodes.find((node) => node.id === from)!,
      nodes.find((node) => node.id === to)!,
      `T${index + 1}`,
    ),
  )
  const map = Object.fromEntries([...nodes, ...edges].map((item) => [item.id, item]))
  const labels: Pick<ShapeElement, 'position' | 'size'>[] = []

  for (const link of edges) {
    const path = routeEdge(link, map)
    const expected = computeConnectorPathPoints(
      map[link.fromId]!,
      map[link.toId]!,
      link.fromAnchor,
      link.toAnchor,
    )
    expect(path[0], link.id).toEqual(expected[0])
    expect(path.at(-1), link.id).toEqual(expected.at(-1))
    const { mid } = resolveConnectorPath(link, path)
    const box = connectorLabelBox(mid, link.text!)
    const label = {
      position: { x: box.x, y: box.y },
      size: { width: box.width, height: box.height },
    }
    for (const node of nodes) {
      if (node.id === link.fromId || node.id === link.toId) continue
      expect(
        path.slice(1).some((point, index) => crosses(path[index]!, point, node)),
        link.id,
      ).toBe(false)
      expect(overlaps(label, node), link.id).toBe(false)
    }
    expect(
      labels.some((previous) => overlaps(label, previous)),
      link.id,
    ).toBe(false)
    labels.push(label)
  }
})

function hasHairpin(points: readonly { x: number; y: number }[]) {
  for (let i = 2; i < points.length; i++) {
    const dx1 = points[i - 1]!.x - points[i - 2]!.x
    const dy1 = points[i - 1]!.y - points[i - 2]!.y
    const dx2 = points[i]!.x - points[i - 1]!.x
    const dy2 = points[i]!.y - points[i - 1]!.y
    if (Math.hypot(dx1, dy1) < 1e-6 || Math.hypot(dx2, dy2) < 1e-6) continue
    if (Math.abs(dy1) < 1e-6 && Math.abs(dy2) < 1e-6 && dx1 * dx2 < 0) return true
    if (Math.abs(dx1) < 1e-6 && Math.abs(dx2) < 1e-6 && dy1 * dy2 < 0) return true
  }
  return false
}

function manhattanLength(points: readonly { x: number; y: number }[]) {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y)
  }
  return total
}

function hasCollinearHorizontalOverlap(
  a: readonly { x: number; y: number }[],
  b: readonly { x: number; y: number }[],
) {
  for (let i = 1; i < a.length; i++) {
    const ap = a[i - 1]!,
      aq = a[i]!
    if (Math.abs(ap.y - aq.y) > 1e-3) continue
    for (let j = 1; j < b.length; j++) {
      const bp = b[j - 1]!,
        bq = b[j]!
      if (Math.abs(bp.y - bq.y) > 1e-3 || Math.abs(ap.y - bp.y) > 1) continue
      const lo = Math.max(Math.min(ap.x, aq.x), Math.min(bp.x, bq.x))
      const hi = Math.min(Math.max(ap.x, aq.x), Math.max(bp.x, bq.x))
      if (hi - lo > 4) return true
    }
  }
  return false
}

it('47 元素生命周期画布三组反向锚点回归：零 180 度折返、跨轴分轨分离、不穿切菱形', () => {
  // 还原 47 元素画布 Bug #1、Bug #2 与 Bug #3 的精确节点坐标与锚点
  const diamond1: ShapeElement = {
    ...card('el-1366b4f9', 566, 1871),
    shapeKind: 'diamond',
    size: { width: 242, height: 116 },
    text: '满足发布标准吗？',
  }
  const passBox: ShapeElement = {
    ...card('el-04d0143d', 408.5, 2043),
    size: { width: 261, height: 46 },
    text: '达标：发布上线',
  }
  const failBox: ShapeElement = {
    ...card('el-cef6a192', 693.5, 2043),
    size: { width: 272, height: 46 },
    text: '未达标：补齐差距项',
  }
  const polishBox: ShapeElement = {
    ...card('el-a669d426', 551, 2266),
    size: { width: 272, height: 65 },
    text: '打磨完善：性能优化',
  }
  const greenBox: ShapeElement = {
    ...card('el-0cfd87f0', 439.5, 2387),
    size: { width: 220, height: 46 },
    text: '持续运营与指标监控',
  }
  const purpleBox: ShapeElement = {
    ...card('el-50ac619c', 683.5, 2387),
    size: { width: 251, height: 46 },
    text: '新反馈进需求池，启动下一轮迭代',
  }
  const diamond2: ShapeElement = {
    ...card('el-92783765', 554.5, 1465),
    shapeKind: 'diamond',
    size: { width: 265, height: 127 },
    text: '测试与评审通过吗？',
  }
  const reworkBox: ShapeElement = {
    ...card('el-5e57837f', 406.5, 1648),
    size: { width: 265, height: 46 },
    text: '不通过：回炉修',
  }

  const bug1Pass: ConnectorElement = {
    ...buildConnectorElement(diamond1, passBox, 'bottom', 'top', '达标'),
    id: 'el-9f5499e5',
  }
  const bug1Fail: ConnectorElement = {
    ...buildConnectorElement(diamond1, failBox, 'right', 'left', '未达标'),
    id: 'el-7639b343',
  }
  const bug2Green: ConnectorElement = {
    ...buildConnectorElement(polishBox, greenBox, 'bottom', 'top'),
    id: 'el-bb597df7',
  }
  const bug2Purple: ConnectorElement = {
    ...buildConnectorElement(polishBox, purpleBox, 'right', 'left', '沉淀反馈，启动下一轮'),
    id: 'el-f86907bf',
    style: { strokeStyle: 'dashed', arrowEnd: true },
  }
  const bug3Rework: ConnectorElement = {
    ...buildConnectorElement(diamond2, reworkBox, 'top', 'bottom', '不通过，回炉修'),
    id: 'el-afaac361',
  }

  const nodes = [diamond1, passBox, failBox, polishBox, greenBox, purpleBox, diamond2, reworkBox]
  const edges = [bug1Pass, bug1Fail, bug2Green, bug2Purple, bug3Rework]
  const map = Object.fromEntries([...nodes, ...edges].map((item) => [item.id, item]))

  const path1Pass = routeEdge(bug1Pass, map)
  const path1Fail = routeEdge(bug1Fail, map)
  const path2Green = routeEdge(bug2Green, map)
  const path2Purple = routeEdge(bug2Purple, map)
  const path3Rework = routeEdge(bug3Rework, map)

  for (const path of [path1Pass, path1Fail, path2Green, path2Purple, path3Rework]) {
    expect(hasHairpin(path)).toBe(false)
    for (const node of nodes) {
      expect(path.slice(1).some((p, i) => segmentCrossesShape(path[i]!, p, node))).toBe(false)
    }
  }
  expect(hasCollinearHorizontalOverlap(path1Pass, path1Fail)).toBe(false)
  expect(hasCollinearHorizontalOverlap(path2Green, path2Purple)).toBe(false)
  expect(path3Rework[1]!.y).toBeLessThan(path3Rework[0]!.y)
})

it('66 元素以撒画布窄距带标签连线回归：远处障碍存在时仍严守局部预算，不再逃逸数千像素', () => {
  const fromA: ShapeElement = {
    ...card('from-a', 380, 340),
    size: { width: 320, height: 96 },
    text: '起点 A',
  }
  const toA: ShapeElement = {
    ...card('to-a', 0, 450),
    size: { width: 340, height: 96 },
    text: '终点 A',
  }
  const fromB: ShapeElement = {
    ...card('from-b', 1140, 990),
    size: { width: 340, height: 90 },
    text: '起点 B',
  }
  const toB: ShapeElement = {
    ...card('to-b', 1140, 1110),
    size: { width: 340, height: 90 },
    text: '终点 B',
  }
  const fromC: ShapeElement = {
    ...card('from-c', 380, 340 + 14),
    position: { x: 380, y: 340 },
    size: { width: 320, height: 96 },
    text: '起点 C',
  }
  const toC: ShapeElement = {
    ...card('to-c', 380, 450),
    size: { width: 320, height: 96 },
    text: '终点 C',
  }
  // 远处底部卡片曾导致旧路由器为放置标签绕行到 y=2569（总长 4292px）
  const distant: ShapeElement = {
    ...card('distant', 0, 2400),
    size: { width: 1400, height: 140 },
    text: '底部汇总区',
  }
  const edgeA: ConnectorElement = {
    ...buildConnectorElement(fromA, toA, 'left', 'right', '触发条件较长标签说明'),
    id: 'el-23414a30',
  }
  const edgeB: ConnectorElement = {
    ...buildConnectorElement(fromB, toB, 'bottom', 'top', '30px 间距长标签'),
    id: 'el-8a87a528',
  }
  const edgeC: ConnectorElement = {
    ...buildConnectorElement(fromC, toC, 'bottom', 'top', '14px 间距长标签'),
    id: 'el-35409132',
  }

  const mapAB = Object.fromEntries(
    [fromA, toA, fromB, toB, distant, edgeA, edgeB].map((el) => [el.id, el]),
  )
  const pathA = routeEdge(edgeA, mapAB)
  const pathB = routeEdge(edgeB, mapAB)
  expect(manhattanLength(pathA)).toBeLessThanOrEqual(160)
  expect(manhattanLength(pathB)).toBeLessThanOrEqual(40)
  expect(pathA.every((p) => p.y < 1000)).toBe(true)
  expect(pathB.every((p) => p.x > 800)).toBe(true)

  const mapC = Object.fromEntries([fromC, toC, distant, edgeC].map((el) => [el.id, el]))
  const pathC = routeEdge(edgeC, mapC)
  expect(manhattanLength(pathC)).toBeLessThanOrEqual(20)
})

it('56 元素红楼梦画布 el-6b0a8071 回归：近邻浮动文本下收缩入口引线并保留锚点法向，零擦边', () => {
  const jiamu: ShapeElement = {
    ...card('jiamu', 750, 88),
    size: { width: 100, height: 44 },
    text: '贾母',
  }
  const jiashe: ShapeElement = {
    ...card('jiashe', 330, 238),
    size: { width: 100, height: 44 },
    text: '贾赦',
  }
  const titleLeft: ShapeElement = {
    ...card('el-bedf5161', 170, 182),
    size: { width: 220, height: 39 },
    text: '荣国府长房分支',
  }
  const titleRight: ShapeElement = {
    ...card('el-68eb98a5', 700, 182),
    size: { width: 360, height: 39 },
    text: '荣国府次房与核心脉络',
  }
  const link: ConnectorElement = {
    ...buildConnectorElement(jiamu, jiashe, 'bottom', 'top'),
    id: 'el-6b0a8071',
  }
  const map = Object.fromEntries(
    [jiamu, jiashe, titleLeft, titleRight, link].map((el) => [el.id, el]),
  )
  const path = routeEdge(link, map)
  // 必须垂直向下离开贾母底边，垂直向下进入贾赦顶边，不沿卡片边缘横刮
  expect(path[0]).toEqual({ x: 800, y: 132 })
  expect(path[1]!.x).toBe(800)
  expect(path[1]!.y).toBeGreaterThan(132)
  expect(path.at(-1)).toEqual({ x: 380, y: 238 })
  expect(path.at(-2)!.x).toBe(380)
  expect(path.at(-2)!.y).toBeLessThan(238)
  expect(hasHairpin(path)).toBe(false)
  expect(manhattanLength(path)).toBeLessThanOrEqual(560)
  for (const obstacle of [titleLeft, titleRight]) {
    expect(path.slice(1).some((p, i) => segmentCrossesShape(path[i]!, p, obstacle))).toBe(false)
  }
})

it('菱形端点与障碍使用精确四边求交，路径既不穿体也允许经过外接盒四角空白', () => {
  const from = card('from', 0, 100)
  const midDiamond: ShapeElement = {
    ...card('mid', 220, 40),
    shapeKind: 'diamond',
    size: { width: 180, height: 180 },
    text: '判断',
  }
  const to = card('to', 480, 100)
  const link = buildConnectorElement(from, to, 'right', 'left')
  const map = Object.fromEntries([from, midDiamond, to, link].map((el) => [el.id, el]))
  const path = routeEdge(link, map)
  expect(path.slice(1).some((p, i) => segmentCrossesShape(path[i]!, p, midDiamond))).toBe(false)
  expect(hasHairpin(path)).toBe(false)
})

it('带长标签连线的受阻卡片紧邻出口引线时，先在未膨胀网格上保持有向搜索且零 180 度折返', () => {
  const from = card('from', 0, 160)
  const to = card('to', 560, 160)
  // 障碍卡片紧邻出口引线右侧，按标签宽度膨胀后会封住 exit 周边网格边，未膨胀网格上仍有有向通路
  const nearExit = { ...card('near', 176, 150), size: { width: 120, height: 100 } }
  const upperWall = { ...card('upper', 40, 68), size: { width: 160, height: 80 } }
  const lowerWall = { ...card('lower', 40, 252), size: { width: 160, height: 80 } }
  const link: ConnectorElement = {
    ...buildConnectorElement(from, to, 'right', 'left', '长标签紧邻出口障碍物绕行说明'),
    id: 'labeled-near-exit',
  }
  const nodes = [from, to, nearExit, upperWall, lowerWall]
  const map = Object.fromEntries([...nodes, link].map((el) => [el.id, el]))
  const path = routeEdge(link, map)
  expect(hasHairpin(path)).toBe(false)
  for (const node of [nearExit, upperWall, lowerWall]) {
    expect(path.slice(1).some((p, i) => segmentCrossesShape(path[i]!, p, node))).toBe(false)
  }
})

it('分轨器收束共线引线点后不残留连续重合顶点，保持折角圆角路径', () => {
  // 构造两条共享同一水平走廊的连线，使后画连线往回向端点收束到原引线位置
  const topA = { ...card('top-a', 100, 100), size: { width: 200, height: 60 } }
  const bottomLeft = { ...card('bottom-l', 0, 216), size: { width: 180, height: 50 } }
  const bottomRight = { ...card('bottom-r', 240, 216), size: { width: 180, height: 50 } }
  const first: ConnectorElement = {
    ...buildConnectorElement(topA, bottomLeft, 'bottom', 'top'),
    id: 'c-first',
  }
  const second: ConnectorElement = {
    ...buildConnectorElement(topA, bottomRight, 'right', 'left'),
    id: 'c-second',
  }
  const map = Object.fromEntries(
    [topA, bottomLeft, bottomRight, first, second].map((el) => [el.id, el]),
  )
  for (const conn of [first, second]) {
    const path = routeEdge(conn, map)
    for (let i = 1; i < path.length; i++) {
      const same =
        Math.abs(path[i]!.x - path[i - 1]!.x) < 1e-6 && Math.abs(path[i]!.y - path[i - 1]!.y) < 1e-6
      expect(same).toBe(false)
    }
    expect(resolveConnectorPath(conn, path).d).toContain(' Q ')
  }
})
