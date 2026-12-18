import type { CanvasElement, ConnectorElement, Point } from '../../shared/element'
import { computeConnectorPathPoints } from '../../shared/geometry'
import {
  connectorFontReady,
  connectorLabelBox,
  nearestLabelPoint,
  polylineMidpoint,
  sampleCubicBezier,
} from './connectorGeometry'

type Box = Pick<CanvasElement, 'position' | 'size'>
const right = (a: Box) => a.position.x + a.size.width
const bottom = (a: Box) => a.position.y + a.size.height
/** 面积比用于识别底框。已知底框的子项按实际边界判定，不能漏掉占比大的嵌套内框。 */
export function containsChild(a: Box, b: Box) {
  return (
    a.position.x <= b.position.x &&
    a.position.y <= b.position.y &&
    right(a) >= right(b) &&
    bottom(a) >= bottom(b) &&
    (a.size.width > b.size.width || a.size.height > b.size.height)
  )
}
export function encloses(a: Box, b: Box) {
  return containsChild(a, b) && a.size.width * a.size.height >= 1.8 * b.size.width * b.size.height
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
  return cards.filter((n) => {
    if (cards.length < 3 || n.size.width <= median * 2) return true
    if (n.type === 'text') return false
    if (n.type !== 'shape' || n.size.height > 80) return true
    // 和普通卡片并排的宽列仍参与推移；不要把整列误判成独立标题。
    return shapes.some(
      (other) =>
        other !== n &&
        (right(other) <= n.position.x || right(n) <= other.position.x) &&
        other.position.y < bottom(n) &&
        n.position.y < bottom(other),
    )
  })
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
  // 按原布局排序，先推列再推行。同批扩容不是固定坐标，下游列要能接收前一列的位移。
  const headers = all
    .filter((n) => n.type === 'text' && !n.sceneId && !indexed.has(n.id))
    .map(current)
    .sort((a, b) => a.position.y - b.position.y)
  for (const axis of ['x', 'y'] as const) {
    const end = axis === 'x' ? right : bottom
    const across = axis === 'x' ? 'y' : 'x'
    const far = axis === 'x' ? bottom : right
    const ordered = [...nodes].sort((a, b) => a.position[axis] - b.position[axis])
    const relocated = new Set(nodes.filter((n) => current(n).position[axis] !== n.position[axis]))
    const advancing: typeof nodes = []
    for (let start = 0; start < ordered.length;) {
      const origin = ordered[start]!.position[axis]
      let stop = start + 1
      while (stop < ordered.length && ordered[stop]!.position[axis] - origin <= 3) stop++
      const group = ordered.slice(start, stop)
      start = stop
      let delta = 0
      for (const node of group) {
        const next = current(node)
        // 主动重定位的节点保留指定坐标，不因同列兄弟的变化而再平移一次。
        if (relocated.has(node)) continue
        for (const prior of advancing) {
          if (end(prior) > node.position[axis]) continue
          const placed = current(prior)
          // 主动跨到别处的卡片不应把途经的列一起带走；自动推移的列则必须保持原顺序。
          if (relocated.has(prior) && placed.position[axis] >= end(next) + 16) continue
          if (
            far(placed) + 16 <= next.position[across] ||
            far(next) + 16 <= placed.position[across]
          )
            continue
          if (end(placed) + 16 <= next.position[axis]) continue
          delta = Math.max(delta, end(placed) + 24 - next.position[axis])
        }
      }
      for (const node of group) {
        let placed = current(node)
        if (delta > 0 && !relocated.has(node)) {
          placed = {
            ...placed,
            position: { ...placed.position, [axis]: placed.position[axis] + delta },
          }
          changes.set(node.id, placed)
        }
        if (axis === 'y' && changes.has(node.id)) {
          for (const header of headers) {
            if (!overlaps(placed, header)) continue
            placed = { ...placed, position: { ...placed.position, y: bottom(header) + 24 } }
            changes.set(node.id, placed)
          }
        }
        // 只向下游传播本次新增的占用，原有空隙足够时不改动未涉及的行列。
        if (end(placed) > end(node)) advancing.push(node)
      }
    }
  }
}

// 线段与矩形的参数区间求交，擦边不视为穿过。
export function crosses(a: Point, b: Point, n: Box) {
  let lo = 0,
    hi = 1
  for (const axis of ['x', 'y'] as const) {
    // 自动锚点的浮点误差可能让沿边线段落入框内约 1e-14px。
    const min = n.position[axis] + 1e-7,
      max = (axis === 'x' ? right(n) : bottom(n)) - 1e-7,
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

/** 允许连线进出所属容器和端点，标签仍需避开端点正文。 */
export function connectorHitsCard(
  card: CanvasElement,
  from: CanvasElement,
  to: CanvasElement,
  points: readonly Point[],
  labelBox: Box | null,
) {
  const endpoint = card === from || card === to
  if (!endpoint && (encloses(card, from) || encloses(card, to))) return false
  if (labelBox && overlaps(card, labelBox)) return true
  return !endpoint && points.some((point, i) => i > 0 && crosses(points[i - 1]!, point, card))
}

// 仅在直接绕行都受阻时使用。按障碍物边界之间的缝隙建网格，与画布像素尺寸无关。
function gapRoute(
  start: Point,
  end: Point,
  boxes: readonly Box[],
  blocked: readonly Box[],
  normal: 'x' | 'y',
  shift: number,
  clearance: number,
): Point[] | undefined {
  // 拐入多折通道时优先在分配侧寻找可容纳标签的路线。仅为挡住原路线的卡片
  // 增加横向或纵向留白，不能封死端点附近原本狭窄的进出口。
  let remaining = 4096
  if (shift || (blocked.length && clearance)) {
    const dimension = normal === 'x' ? 'width' : 'height'
    const padded = boxes.map((n) =>
      !blocked.includes(n)
        ? n
        : {
            position: { ...n.position, [normal]: n.position[normal] - clearance },
            size: { ...n.size, [dimension]: n.size[dimension] + 2 * clearance },
          },
    )
    const preferred = search(padded, shift)
    if (preferred) return preferred
    if (shift && blocked.length) {
      const tight = search(boxes, shift)
      if (tight) return tight
    }
  }
  return search(boxes, 0)

  function search(obstacles: readonly Box[], side: number) {
    function lanes(axis: 'x' | 'y') {
      const extent = axis === 'x' ? right : bottom
      const edges = [
        ...new Set(obstacles.flatMap((box) => [box.position[axis], extent(box)])),
      ].sort((a, b) => a - b)
      const values = new Set([start[axis], end[axis], edges[0]! - 24, edges.at(-1)! + 24])
      for (let i = 1; i < edges.length; i++) values.add((edges[i - 1]! + edges[i]!) / 2)
      if (side && axis === along) {
        values.add(center - radius)
        values.add(center + radius)
      }
      return [...values].sort((a, b) => a - b)
    }
    // 两端各留至多 48px 从锚点穿过窄缝。错位时只对穿过中段的线段分侧，
    // 不能只过滤网格点，否则两条线都会选端点之间的同一条走廊。
    const along = normal === 'x' ? 'y' : 'x'
    const center = (start[along] + end[along]) / 2
    const half = Math.abs(end[along] - start[along]) / 2
    const radius = Math.max(half - 48, half / 2)
    const lane = (start[normal] + end[normal]) / 2 + side
    function wrongSide(a: Point, b: Point) {
      if (!side || a[along] === b[along]) return false
      if (
        Math.max(a[along], b[along]) <= center - radius ||
        Math.min(a[along], b[along]) >= center + radius
      )
        return false
      return side < 0 ? a[normal] > lane : a[normal] < lane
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
    for (let i = 0; i < queue.length && remaining > 0; i++, remaining--) {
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
        if (wrongSide(a, b) || obstacles.some((box) => crosses(a, b, box))) continue
        previous.set(next, id)
        queue.push(next)
      }
    }
  }
}

const detours = new WeakSet<readonly Point[]>()
export function isDetour(points: readonly Point[]) {
  return detours.has(points)
}
type ElementMap = Readonly<Record<string, CanvasElement>>
interface RoutedLayout {
  readonly fontReady: boolean
  readonly paths: Map<ConnectorElement, readonly Point[]>
  readonly foreground: Set<ConnectorElement>
}
const layouts = new WeakMap<ElementMap, RoutedLayout>()
const labelPositions = new WeakMap<readonly Point[], Point>()
export function routedLabelPosition(path: readonly Point[]) {
  return labelPositions.get(path)
}

/** 相交的边可能共享一个中点。以不可变画布快照为单位排一次标签，避免绘制顺序影响编辑器落点。 */
export function routeEdge(edge: ConnectorElement, map: ElementMap) {
  return routedLayout(map).paths.get(edge) ?? computeRoute(edge, map)
}

function routedLayout(map: ElementMap) {
  const cached = layouts.get(map)
  if (cached && (cached.fontReady || !connectorFontReady())) return cached
  const paths = new Map<ConnectorElement, readonly Point[]>()
  const all = Object.values(map)
  for (const item of all) {
    if (item.type !== 'connector' || !map[item.fromId] || !map[item.toId]) continue
    paths.set(item, computeRoute(item, map))
  }
  separateChannels(paths, map, all)
  const layout = {
    paths,
    fontReady: connectorFontReady(),
    foreground: placeLabels(map, all, paths),
  }
  layouts.set(map, layout)
  return layout
}

interface Channel {
  readonly position: number
  readonly start: number
  readonly end: number
}

/** 只平移两个折点。候选通道不能导致引线反向或穿过其他节点。 */
function availableChannel(
  points: readonly Point[],
  index: number,
  axis: 'x' | 'y',
  occupied: readonly Channel[],
  obstacles: readonly CanvasElement[],
) {
  const before = points[index - 1]!,
    a = points[index]!,
    b = points[index + 1]!,
    after = points[index + 2]!
  for (let slot = 1; slot <= occupied.length + 1; slot++) {
    const delta = 14 * slot
    for (const value of [a[axis] + delta, a[axis] - delta]) {
      if (occupied.some((lane) => Math.abs(value - lane.position) < 12)) continue
      if (
        (value - before[axis]) * (a[axis] - before[axis]) <= 0 ||
        (value - after[axis]) * (a[axis] - after[axis]) <= 0
      )
        continue
      const first = { ...a, [axis]: value }
      const second = { ...b, [axis]: value }
      const blocked = obstacles.some(
        (n) => crosses(before, first, n) || crosses(first, second, n) || crosses(second, after, n),
      )
      if (!blocked) return value
    }
  }
  return a[axis]
}

/** 同一节点侧面进出的边共用短引线，折弯后的平行中段按文档顺序就近分轨。 */
function separateChannels(
  paths: Map<ConnectorElement, readonly Point[]>,
  map: ElementMap,
  all: CanvasElement[],
) {
  const reserved = new Map<string, Channel[]>()
  const nodes = all.filter(
    (n) =>
      n.type !== 'connector' && n.type !== 'scene' && (!n.sceneId || isBranchScene(map[n.sceneId])),
  )
  for (const [edge, path] of paths) {
    if (path.length < 4 || (edge.style.pathStyle === 'bezier' && !isDetour(path))) continue
    const from = map[edge.fromId]!
    const to = map[edge.toId]!
    const points = [...path]
    for (let i = 1; i < points.length - 2; i++) {
      const before = points[i - 1]!,
        a = points[i]!,
        b = points[i + 1]!,
        after = points[i + 2]!
      const axis = a.x === b.x ? 'x' : 'y'
      const along = axis === 'x' ? 'y' : 'x'
      if (
        a[axis] !== b[axis] ||
        a[along] === b[along] ||
        before[along] !== a[along] ||
        after[along] !== b[along]
      )
        continue
      const start = Math.min(a[along], b[along])
      const end = Math.max(a[along], b[along])
      const lanes = []
      for (const [id, anchor, exit] of [
        [edge.fromId, path[0]!, path[1]!],
        [edge.toId, path.at(-1)!, path.at(-2)!],
      ] as const) {
        if (anchor[axis] === exit[axis]) continue
        const key = axis + Math.sign(exit[axis] - anchor[axis]) + ':' + id
        if (!reserved.has(key)) reserved.set(key, [])
        lanes.push(reserved.get(key)!)
      }
      const occupied = lanes.flat().filter((lane) => lane.start < end && lane.end > start)
      let position = a[axis]
      if (occupied.some((lane) => Math.abs(position - lane.position) < 12)) {
        const obstacles = nodes.filter(
          (n) => n === from || n === to || (!encloses(n, from) && !encloses(n, to)),
        )
        position = availableChannel(points, i, axis, occupied, obstacles)
        if (position !== a[axis]) {
          points[i] = { ...a, [axis]: position }
          points[i + 1] = { ...b, [axis]: position }
          detours.add(points)
          paths.set(edge, points)
        }
      }
      for (const lane of lanes) lane.push({ position, start, end })
    }
  }
}

/** 只有标签在所有落点均会被后画的连线盖住时才将其提到上层，不更改文档顺序。 */
export function connectorPaintOrder(edges: readonly ConnectorElement[], map: ElementMap) {
  if (!edges.some((n) => n.text)) return edges
  const { foreground } = routedLayout(map)
  if (!foreground.size) return edges
  return [...edges].sort((a, b) => Number(foreground.has(a)) - Number(foreground.has(b)))
}

function placeLabels(
  map: ElementMap,
  all: CanvasElement[],
  routes: Map<ConnectorElement, readonly Point[]>,
) {
  const reserved: Box[] = []
  const foreground = new Set<ConnectorElement>()
  const lines = [...routes.values()]
  const nodes = all.filter((n) => n.type !== 'connector' && n.type !== 'scene' && !n.sceneId)
  // 卡片夹缝中的短边可选位置最少，先为它留空。遮挡检查仍按真实绘制顺序。
  const pending = Array.from(routes, ([edge, path], index) => ({
    edge,
    path,
    index,
    length: path.reduce(
      (sum, p, i) => (i ? sum + Math.hypot(p.x - path[i - 1]!.x, p.y - path[i - 1]!.y) : 0),
      0,
    ),
  }))
    .filter(({ edge }) => edge.text)
    .sort((a, b) => a.length - b.length)
  for (const { edge, path, index } of pending) {
    const from = map[edge.fromId]!,
      to = map[edge.toId]!
    const obstacles = nodes.filter(
      (n) => n === from || n === to || (!encloses(n, from) && !encloses(n, to)),
    )
    // 同一条边的字形只需测量一次，沿折线试探位置时仅平移包围盒。
    const { x, y, width, height } = connectorLabelBox({ x: 0, y: 0 }, edge.text!)
    const labelAt = (p: Point) => ({
      position: { x: p.x + x, y: p.y + y },
      size: { width, height },
    })
    const mid =
      edge.style.pathStyle === 'bezier' && !isDetour(path) && path.length > 2
        ? path[(path.length - 1) / 2]!
        : polylineMidpoint(path)
    const free = (box: Box) =>
      !obstacles.some((n) => overlaps(box, n, 2)) && !reserved.some((n) => overlaps(box, n, 4))
    // 后画的线与透明热区会盖住先画的标签，优先避开它们。没有位置时优先保住文字和节点净空。
    const crossed = (box: Box, start = 0) => {
      for (let j = start; j < lines.length; j++) {
        if (j === index) continue
        const line = lines[j]!
        if (line.some((v, k) => k > 0 && crosses(line[k - 1]!, v, box))) return true
      }
      return false
    }
    const clear = nearestLabelPoint(path, mid, width, (p) => {
      const box = labelAt(p)
      return free(box) && !crossed(box)
    })
    const anchor = clear ?? nearestLabelPoint(path, mid, width, (p) => free(labelAt(p))) ?? mid
    const box = labelAt(anchor)
    if (!clear && crossed(box, index + 1)) foreground.add(edge)
    if (anchor !== mid) labelPositions.set(path, anchor)
    reserved.push(box)
  }
  return foreground
}

function isBranchScene(frame: CanvasElement | undefined) {
  return (
    frame?.type === 'scene' &&
    frame.spec.template === 'mindmap' &&
    (frame.spec.layout === 'fishbone' || frame.spec.layout === 'tree')
  )
}

function computeRoute(edge: ConnectorElement, map: ElementMap) {
  const from = map[edge.fromId]!,
    to = map[edge.toId]!
  const base = computeConnectorPathPoints(from, to, edge.fromAnchor, edge.toAnchor)
  const a = base[0]!,
    b = base.at(-1)!
  const frame = edge.sceneId ? map[edge.sceneId] : undefined
  const points =
    frame?.type === 'scene' &&
    frame.spec.layout === 'fishbone' &&
    edge.style.pathStyle === 'straight'
      ? [a, b]
      : edge.style.pathStyle === 'bezier'
        ? sampleCubicBezier(a, b, edge.fromAnchor, edge.toAnchor)
        : base
  const all = Object.values(map)
  const peers = all.filter(
    (n): n is ConnectorElement =>
      n.type === 'connector' &&
      ((n.fromId === from.id && n.toId === to.id) || (n.toId === from.id && n.fromId === to.id)),
  )
  const index = peers.findIndex((n) => n.id === edge.id)
  const offset = index > -1 ? index - (peers.length - 1) / 2 : 0
  const horizontal = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y)
  const obstacles = all.filter(
    (n) =>
      n !== from &&
      n !== to &&
      n.type !== 'connector' &&
      n.type !== 'scene' &&
      (!n.sceneId || isBranchScene(map[n.sceneId])) &&
      !encloses(n, from) &&
      !encloses(n, to),
  )
  const intersects = (path: readonly Point[], box: Box) =>
    path.some((p, i) => i > 0 && crosses(path[i - 1]!, p, box))
  // 菱形、圆形与显式中心锚点可能位于外接矩形内部，不能用该矩形封死出入口。
  const endpoints = [from, to].filter((box, i) => {
    const point = i === 0 ? a : b
    return !crosses(point, point, box)
  })
  const blocked = obstacles.filter((n) => intersects(points, n))
  const nodes = [from, to, ...obstacles]
  const labelFits = (path: readonly Point[]) => {
    if (!edge.text) return true
    const { x, y, width, height } = connectorLabelBox(polylineMidpoint(path), edge.text)
    const label = { position: { x, y }, size: { width, height } }
    return !nodes.some((n) => overlaps(label, n, 2))
  }
  // 双向边采用相互垂直的锚点时，保留引线让分轨器平移中段，再沿线避让标签。
  const perpendicularPair =
    offset !== 0 &&
    edge.style.pathStyle !== 'bezier' &&
    base.length >= 4 &&
    (base[1]!.x === a.x) !== (base.at(-2)!.x === b.x)
  if (
    !blocked.length &&
    (perpendicularPair || (!offset && labelFits(points))) &&
    !endpoints.some((n) => intersects(points, n))
  )
    return points
  // 折返时从原始锚点的外扩点开始搜索。直接从端点折弯会让箭头贴着卡片边界横切。
  const boxes = [...endpoints, ...obstacles]
  const exit = base[1]!,
    entry = base.at(-2)!
  const anchored =
    !offset &&
    base.length >= 4 &&
    edge.fromAnchor &&
    edge.toAnchor &&
    edge.fromAnchor !== 'auto' &&
    edge.toAnchor !== 'auto' &&
    !boxes.some((n) => crosses(a, exit, n) || crosses(entry, b, n))
  const foldsBack = endpoints.some((n) => intersects(base, n))
  const straight =
    anchored &&
    !foldsBack &&
    blocked.length > 0 &&
    base.every((p) => (horizontal ? p.y === a.y : p.x === a.x))
  if (anchored && !straight && (blocked.length > 0 || foldsBack)) {
    const middle = gapRoute(exit, entry, boxes, blocked, horizontal ? 'y' : 'x', 0, 0)
    if (middle) {
      const path = [a, ...middle, b]
      detours.add(path)
      return path
    }
  }
  const width = Math.max(
    connectorLabelBox(a, edge.text ?? '').width,
    ...peers.map((n) => connectorLabelBox(a, n.text ?? '').width),
  )
  const candidates: Point[][] = []
  // 首选两端主轴的近端走廊。端点错位时，另一方向可能是唯一不会切入卡片的路线。
  const laneSpacing = (alongX: boolean) => (alongX ? 32 : Math.max(32, width + 8))
  for (const alongX of [horizontal, !horizontal]) {
    const lane = (v: number) => {
      // 同行或同列受阻时在两端引线后立即转弯，保持原直线中段的空白可交互。
      const first = straight ? exit : a
      const last = straight ? entry : b
      const bends = alongX
        ? [
            { x: first.x, y: v },
            { x: last.x, y: v },
          ]
        : [
            { x: v, y: first.y },
            { x: v, y: last.y },
          ]
      return straight ? [a, first, ...bends, last, b] : [a, ...bends, b]
    }
    const spacing = laneSpacing(alongX)
    const shift = offset * spacing
    if (offset && alongX === horizontal)
      candidates.push(lane((alongX ? a.y + b.y : a.x + b.x) / 2 + shift))
    const clearance = (alongX ? 24 : Math.max(24, width / 2 + 8)) + Math.abs(shift)
    for (const boxes of [
      [from, to, ...blocked],
      [from, to, ...obstacles],
    ]) {
      const low = Math.min(...boxes.map((n) => (alongX ? n.position.y : n.position.x))) - clearance
      const high = Math.max(...boxes.map((n) => (alongX ? bottom(n) : right(n)))) + clearance
      // 若一侧被端点挡住，反向边在同侧使用更外层的走廊，避免再次重合。
      const extra = offset ? spacing * Math.ceil(peers.length / 2) : 0
      if (offset > 0) candidates.push(lane(high), lane(low - extra))
      else candidates.push(lane(low), lane(high + extra))
      if (blocked.length === obstacles.length) break
    }
  }
  let fallback: Point[] | undefined
  for (const candidate of candidates) {
    if (boxes.some((n) => intersects(candidate, n))) continue
    fallback ??= candidate
    if (labelFits(candidate)) {
      detours.add(candidate)
      return candidate
    }
  }
  const clearance = width || offset ? (horizontal ? 24 : Math.max(24, width / 2 + 8)) : 0
  const path =
    fallback ??
    gapRoute(
      a,
      b,
      boxes,
      blocked,
      horizontal ? 'y' : 'x',
      offset * laneSpacing(horizontal),
      clearance,
    ) ??
    candidates[0]!
  detours.add(path)
  return path
}

type InsertedShape = { position: Point; readonly size: Box['size']; readonly shapeKind?: string }

// 大矩形一次框选多张旧卡片时，底框本身不占据新行。
export function groupsExistingCards(box: InsertedShape, cards: readonly CanvasElement[]) {
  if (box.shapeKind !== undefined && box.shapeKind !== 'rectangle') return false
  let children = 0
  for (const n of cards) {
    if (n.type !== 'connector' && n.type !== 'scene' && encloses(box, n) && ++children >= 2)
      return true
  }
  return false
}

// 在已有列内插入详情时，从第一张受阻的卡片开始整行顺延。显式关闭避让时不走此分支。
export function reserveRows(all: readonly CanvasElement[], added: readonly InsertedShape[]) {
  if (!added.length) return []
  const cards = layoutCards(all.filter((n) => !n.sceneId))
  // 仅修改本批新建草稿，旧节点位置通过同一事务提交。自动测量后详情之间也可能不再有足够的间距。
  const aligned: InsertedShape[] = []
  for (const box of [...added].sort((a, b) => a.position.y - b.position.y)) {
    if (groupsExistingCards(box, all)) continue
    const sameColumn = (n: Box) => Math.abs(n.position.x - box.position.x) <= 3
    const anchors = cards.filter((n) => sameColumn(n) && bottom(n) <= box.position.y)
    if (!anchors.length) continue
    let lastBottom = Math.min(...anchors.map(bottom))
    for (const earlier of aligned)
      if (sameColumn(earlier)) lastBottom = Math.max(lastBottom, bottom(earlier))
    if (box.position.y < lastBottom + 16) box.position = { ...box.position, y: lastBottom + 24 }
    aligned.push(box)
  }
  if (!aligned.length) return []
  const rows = [...cards].sort((a, b) => a.position.y - b.position.y)
  const updates = []
  let offset = 0
  for (let start = 0, stop = 0; start < rows.length; start = stop) {
    const y = rows[start]!.position.y
    while (stop < rows.length && rows[stop]!.position.y - y <= 3) stop++
    const row = rows.slice(start, stop)
    // 详情可能从旧行中部开始。每次推移后再检查新位置，不用远处无关卡片的底边计算位移。
    for (const box of aligned) {
      if (
        row.some((n) =>
          overlaps(
            { position: { x: n.position.x, y: n.position.y + offset }, size: n.size },
            box,
            16,
          ),
        )
      )
        offset = bottom(box) + 24 - y
    }
    if (offset)
      for (const n of row)
        updates.push({
          id: n.id,
          type: n.type,
          data: { position: { ...n.position, y: n.position.y + offset } },
        })
  }
  return updates
}
