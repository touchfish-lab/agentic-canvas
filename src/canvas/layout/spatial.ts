import type { CanvasElement, ConnectorElement, Point } from '../../shared/element'
import { computeConnectorPathPoints } from '../../shared/geometry'

type Box = Pick<CanvasElement, 'position' | 'size'>
const right = (a: Box) => a.position.x + a.size.width
const bottom = (a: Box) => a.position.y + a.size.height
export function encloses(a: Box, b: Box) {
  return (
    a.position.x <= b.position.x &&
    a.position.y <= b.position.y &&
    right(a) >= right(b) &&
    bottom(a) >= bottom(b) &&
    a.size.width * a.size.height >= 1.8 * b.size.width * b.size.height
  )
}
export function containers(nodes: readonly CanvasElement[]) {
  return new Set(
    nodes
      .filter(
        (n) =>
          n.type === 'shape' &&
          n.shapeKind === 'rectangle' &&
          !n.sceneId &&
          nodes.some(
            (b) => b !== n && b.type !== 'connector' && b.type !== 'scene' && encloses(n, b),
          ),
      )
      .map((n) => n.id),
  )
}
export function layoutCards(nodes: readonly CanvasElement[]) {
  const visible = nodes.filter((n) => n.type !== 'connector' && n.type !== 'scene')
  const frames = containers(visible)
  const cards = visible.filter((n) => !frames.has(n.id))
  // 流程节点以同类宽度为基准，避免大量小号旁注把普通矩形误判为横幅。
  const shapes = cards.filter((n) => n.type === 'shape')
  const widths = (shapes.length ? shapes : cards).map((n) => n.size.width).sort((a, b) => a - b)
  const median = widths[Math.floor((widths.length - 1) / 2)] ?? 0
  return cards.filter(
    (n) =>
      !(
        cards.length >= 3 &&
        n.size.width > median * 2 &&
        (n.type === 'text' || n.size.height <= 80)
      ),
  )
}
export function overlaps(a: Box, b: Box, gap = 0) {
  return (
    a.position.x < right(b) + gap &&
    b.position.x < right(a) + gap &&
    a.position.y < bottom(b) + gap &&
    b.position.y < bottom(a) + gap
  )
}

// 仅移动被本轮扩展触及的行或列，不重排无关的旧冲突。
export function pushDownstream(all: readonly CanvasElement[], changes: Map<string, CanvasElement>) {
  const nodes = layoutCards(all.filter((n) => !n.sceneId))
  const current = (n: CanvasElement) => changes.get(n.id) ?? n
  // 单端附属卡随主干纵向位移，显式指定的新坐标优先。
  const adjacent = new Map<string, string[]>()
  for (const edge of all)
    if (edge.type === 'connector') {
      for (const [a, b] of [
        [edge.fromId, edge.toId],
        [edge.toId, edge.fromId],
      ] as const) {
        adjacent.set(a, [...(adjacent.get(a) ?? []), b])
      }
    }
  const indexed = new Map(nodes.map((n) => [n.id, n]))
  for (const leaf of nodes) {
    const links = adjacent.get(leaf.id)
    if (links?.length !== 1 || changes.has(leaf.id)) continue
    const parent = indexed.get(links[0]!)
    if (
      !parent ||
      !changes.has(parent.id) ||
      Math.abs(leaf.position.x - parent.position.x) < parent.size.width
    )
      continue
    const dy = current(parent).position.y - parent.position.y
    if (dy)
      changes.set(leaf.id, { ...leaf, position: { ...leaf.position, y: leaf.position.y + dy } })
  }
  const queue = nodes.filter((n) => changes.has(n.id))
  const moved = new Set(queue.map((n) => n.id))
  const headers = all.filter((n) => n.type === 'text' && !n.sceneId && !nodes.includes(n))
  for (const seed of queue) {
    let a = current(seed)
    for (const header of headers)
      if (overlaps(a, header)) {
        a = { ...a, position: { x: a.position.x, y: bottom(header) + 24 } }
        changes.set(a.id, a)
      }
    // 从近到远处理原有行列，让后面的列能看到前一列的新边界。
    const downstream = nodes
      .filter((n) => !moved.has(n.id) && overlaps(a, n, 16))
      .sort((l, r) => {
        const distance = (n: CanvasElement) =>
          n.position.x >= right(seed) ? n.position.x - right(seed) : n.position.y - bottom(seed)
        return distance(l) - distance(r)
      })
    for (const next of downstream) {
      const b = current(next)
      if (moved.has(b.id) || !overlaps(a, b, 16) || overlaps(seed, next, 0)) continue
      const horizontal = next.position.x >= right(seed)
      if (!horizontal && next.position.y < bottom(seed)) continue
      const axis = horizontal ? 'x' : 'y'
      const end = horizontal ? right : bottom
      let delta = end(a) + 24 - b.position[axis]
      // 同一次扩宽可能覆盖多列，不能将每列都推到相同的边界。
      for (const prior of nodes) {
        if (!moved.has(prior.id) || end(prior) > next.position[axis]) continue
        const placed = current(prior)
        const aligned = { ...b, position: { ...b.position, [axis]: placed.position[axis] } }
        if (overlaps(aligned, placed, 16))
          delta = Math.max(delta, end(placed) + 24 - b.position[axis])
      }
      if (delta <= 0) continue
      for (const sibling of nodes) {
        if (moved.has(sibling.id) || Math.abs(sibling.position[axis] - b.position[axis]) > 3)
          continue
        moved.add(sibling.id)
        changes.set(sibling.id, {
          ...sibling,
          position: { ...sibling.position, [axis]: sibling.position[axis] + delta },
        })
        queue.push(sibling)
      }
    }
  }
}

// 线段与矩形的参数区间求交，擦边不视为穿过。
export function crosses(a: Point, b: Point, n: Box) {
  let lo = 0,
    hi = 1
  for (const axis of ['x', 'y'] as const) {
    const min = n.position[axis],
      max = axis === 'x' ? right(n) : bottom(n),
      d = b[axis] - a[axis]
    if (!d) {
      if (a[axis] <= min || a[axis] >= max) return false
      continue
    }
    const l = (min - a[axis]) / d,
      r = (max - a[axis]) / d
    lo = Math.max(lo, Math.min(l, r))
    hi = Math.min(hi, Math.max(l, r))
  }
  return lo < hi
}
// 仅在直接绕行都受阻时使用。按障碍物边界之间的缝隙建网格，与画布像素尺寸无关。
function gapRoute(start: Point, end: Point, boxes: readonly Box[]): Point[] | undefined {
  function lanes(axis: 'x' | 'y') {
    const extent = axis === 'x' ? right : bottom
    const edges = [...new Set(boxes.flatMap((box) => [box.position[axis], extent(box)]))].sort(
      (a, b) => a - b,
    )
    const values = new Set([start[axis], end[axis], edges[0]! - 24, edges.at(-1)! + 24])
    for (let i = 1; i < edges.length; i++) values.add((edges[i - 1]! + edges[i]!) / 2)
    return [...values].sort((a, b) => a - b)
  }
  const xs = lanes('x'),
    ys = lanes('y')
  const index = (point: Point) => ys.indexOf(point.y) * xs.length + xs.indexOf(point.x)
  const point = (id: number) => ({ x: xs[id % xs.length]!, y: ys[Math.floor(id / xs.length)]! })
  const first = index(start),
    last = index(end)
  const queue = [first]
  const previous = new Map([[first, -1]])
  // 限制密集画布上单条边的搜索开销，不可达时保留原候选及冲突回执。
  for (let i = 0; i < queue.length && i < 4096; i++) {
    const id = queue[i]!
    const a = point(id)
    if (id === last) {
      const path: Point[] = []
      for (let cursor = last; cursor !== -1; cursor = previous.get(cursor)!) {
        const p = point(cursor)
        const q = path.at(-1),
          r = path.at(-2)
        if (q && r && ((p.x === q.x && q.x === r.x) || (p.y === q.y && q.y === r.y))) path.pop()
        path.push(p)
      }
      return path.reverse()
    }
    const col = id % xs.length
    for (const next of [id - 1, id + 1, id - xs.length, id + xs.length]) {
      if (next < 0 || next >= xs.length * ys.length || previous.has(next)) continue
      if (Math.abs((next % xs.length) - col) > 1) continue
      const b = point(next)
      if (boxes.some((box) => crosses(a, b, box))) continue
      previous.set(next, id)
      queue.push(next)
    }
  }
}

const detours = new WeakSet<readonly Point[]>()
export function isDetour(points: readonly Point[]) {
  return detours.has(points)
}
export function routeEdge(edge: ConnectorElement, map: Readonly<Record<string, CanvasElement>>) {
  const from = map[edge.fromId]!,
    to = map[edge.toId]!
  const points = computeConnectorPathPoints(from, to, edge.fromAnchor, edge.toAnchor)
  const all = Object.values(map)
  const peers = all.filter(
    (n) =>
      n.type === 'connector' &&
      ((n.fromId === from.id && n.toId === to.id) || (n.toId === from.id && n.fromId === to.id)),
  )
  const offset =
    peers.length > 1 ? (peers.findIndex((n) => n.id === edge.id) - (peers.length - 1) / 2) * 32 : 0
  const a = points[0]!,
    b = points.at(-1)!
  const horizontal = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y)
  const obstacles = all.filter(
    (n) =>
      n !== from &&
      n !== to &&
      n.type !== 'connector' &&
      n.type !== 'scene' &&
      !n.sceneId &&
      !encloses(n, from) &&
      !encloses(n, to),
  )
  const hits = (path: readonly Point[]) =>
    obstacles.filter((n) => path.some((p, i) => i > 0 && crosses(path[i - 1]!, p, n)))
  const blocked = hits(points)
  const short = edge.text && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < edge.text.length * 12 + 24
  if (!blocked.length && !offset && !short) return points
  const candidates: Point[][] = []
  const lane = (v: number) =>
    horizontal
      ? [a, { x: a.x, y: v }, { x: b.x, y: v }, b]
      : [a, { x: v, y: a.y }, { x: v, y: b.y }, b]
  if (offset && !short) candidates.push(lane((horizontal ? a.y + b.y : a.x + b.x) / 2 + offset))
  for (const boxes of [
    [from, to, ...blocked],
    [from, to, ...obstacles],
  ]) {
    const low =
      Math.min(...boxes.map((n) => (horizontal ? n.position.y : n.position.x))) -
      24 -
      Math.abs(offset)
    const high =
      Math.max(...boxes.map((n) => (horizontal ? bottom(n) : right(n)))) + 24 + Math.abs(offset)
    candidates.push(...(offset > 0 ? [lane(high), lane(low)] : [lane(low), lane(high)]))
  }
  const path =
    candidates.find((p) => !hits(p).length) ??
    gapRoute(a, b, [from, to, ...obstacles]) ??
    candidates[0]!
  detours.add(path)
  return path
}

// 在已有列内插入详情时，按整行预留空间。显式关闭避让时保持原坐标。
export function reserveRows(all: readonly CanvasElement[], added: readonly Box[]) {
  const cards = layoutCards(all.filter((n) => !n.sceneId))
  const aligned = added.filter((box) =>
    cards.some((n) => Math.abs(box.position.x - n.position.x) <= 3 && bottom(n) <= box.position.y),
  )
  if (!aligned.length || cards.length < 3) return []
  const first = Math.min(...aligned.map((n) => n.position.y))
  const row = cards.filter(
    (n) => n.position.y >= first - 16 && aligned.some((a) => overlaps(a, n, 16)),
  )
  if (!row.length) return []
  const start = Math.min(...row.map((n) => n.position.y))
  const offset = Math.max(...aligned.map(bottom)) + 24 - start
  return cards
    .filter((n) => n.position.y >= start - 3)
    .map((n) => ({
      id: n.id,
      type: n.type,
      data: { position: { ...n.position, y: n.position.y + offset } },
    }))
}
