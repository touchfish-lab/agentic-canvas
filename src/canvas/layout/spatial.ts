import type { CanvasElement, ConnectorElement, Point, ShapeElement } from '../../shared/element'
import { computeConnectorPathPoints, isConcreteConnectorSide } from '../../shared/geometry'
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

type Obstacle = Box | CanvasElement

function isShapeKind(node: Obstacle, kind: ShapeElement['shapeKind']): node is ShapeElement {
  return 'type' in node && node.type === 'shape' && node.shapeKind === kind
}

/** 线段与图形精确内部求交：矩形用外接盒，菱形用四半平面裁剪，圆形用椭圆方程。 */
export function segmentCrossesShape(a: Point, b: Point, n: Obstacle): boolean {
  if (!crosses(a, b, n)) return false
  const hw = n.size.width / 2
  const hh = n.size.height / 2
  if (hw <= 0 || hh <= 0) return false
  const cx = n.position.x + hw
  const cy = n.position.y + hh
  const ax = (a.x - cx) / hw
  const ay = (a.y - cy) / hh
  const dx = (b.x - a.x) / hw
  const dy = (b.y - a.y) / hh

  if (isShapeKind(n, 'diamond')) {
    let lo = 0
    let hi = 1
    const eps = 1 - 1e-6
    for (const [sx, sy] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const num = eps - (sx * ax + sy * ay)
      const den = sx * dx + sy * dy
      if (Math.abs(den) < 1e-12) {
        if (num <= 0) return false
      } else if (den > 0) {
        hi = Math.min(hi, num / den)
      } else {
        lo = Math.max(lo, num / den)
      }
      if (lo >= hi) return false
    }
    return lo < hi
  }

  if (isShapeKind(n, 'circle')) {
    const qa = dx * dx + dy * dy
    const qb = 2 * (ax * dx + ay * dy)
    const qc = ax * ax + ay * ay - (1 - 1e-6) ** 2
    if (qa < 1e-12) return qc < 0
    const disc = qb * qb - 4 * qa * qc
    if (disc <= 0) return false
    const sqrtDisc = Math.sqrt(disc)
    const t0 = (-qb - sqrtDisc) / (2 * qa)
    const t1 = (-qb + sqrtDisc) / (2 * qa)
    return Math.max(0, t0) < Math.min(1, t1)
  }

  return true
}

/** 包围盒与图形精确重叠判定：菱形和椭圆按可分离的轴向最近距离判定。 */
function boxOverlapsShape(box: Box, n: Obstacle, gap = 0): boolean {
  if (!overlaps(box, n, gap)) return false
  const hw = n.size.width / 2
  const hh = n.size.height / 2
  if (hw <= 0 || hh <= 0) return false
  const cx = n.position.x + hw
  const cy = n.position.y + hh
  const minDx = Math.max(0, box.position.x - gap - cx, cx - (right(box) + gap))
  const minDy = Math.max(0, box.position.y - gap - cy, cy - (bottom(box) + gap))

  if (isShapeKind(n, 'diamond')) {
    return minDx / hw + minDy / hh < 1
  }
  if (isShapeKind(n, 'circle')) {
    return (minDx / hw) ** 2 + (minDy / hh) ** 2 < 1
  }
  return true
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
  if (labelBox && boxOverlapsShape(labelBox, card)) return true
  return (
    !endpoint &&
    points.some((point, i) => i > 0 && segmentCrossesShape(points[i - 1]!, point, card))
  )
}

type GridDir = 0 | 1 | 2 | 3 // 0:+x, 1:-x, 2:+y, 3:-y

const BEND_PENALTY = 60

function oppositeDir(dir: GridDir): GridDir {
  return (dir ^ 1) as GridDir
}

function segmentDir(a: Point, b: Point): GridDir | undefined {
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return undefined
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 0 : 1
  return dy > 0 ? 2 : 3
}

function anchorOutwardDir(anchor: Point, node: Box): GridDir | undefined {
  const eps = 1e-3
  if (
    Math.abs(anchor.x - right(node)) < eps &&
    anchor.y > node.position.y + eps &&
    anchor.y < bottom(node) - eps
  )
    return 0
  if (
    Math.abs(anchor.x - node.position.x) < eps &&
    anchor.y > node.position.y + eps &&
    anchor.y < bottom(node) - eps
  )
    return 1
  if (
    Math.abs(anchor.y - bottom(node)) < eps &&
    anchor.x > node.position.x + eps &&
    anchor.x < right(node) - eps
  )
    return 2
  if (
    Math.abs(anchor.y - node.position.y) < eps &&
    anchor.x > node.position.x + eps &&
    anchor.x < right(node) - eps
  )
    return 3
  return undefined
}

function stepFromAnchor(anchor: Point, dir: GridDir, distance: number): Point {
  if (dir === 0) return { x: anchor.x + distance, y: anchor.y }
  if (dir === 1) return { x: anchor.x - distance, y: anchor.y }
  if (dir === 2) return { x: anchor.x, y: anchor.y + distance }
  return { x: anchor.x, y: anchor.y - distance }
}

function polylineLength(points: readonly Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y)
  }
  return total
}

/** 当默认 24px 引线触碰近邻障碍时，在安全空隙内收缩引线长度以保留锚点法向。 */
function clampedStub(anchor: Point, target: Point, boxes: readonly Obstacle[]): Point | null {
  const dx = target.x - anchor.x
  const dy = target.y - anchor.y
  const length = Math.hypot(dx, dy)
  if (length < 1e-6) return null
  let limit = length
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sign = dx > 0 ? 1 : -1
    for (const box of boxes) {
      if (anchor.y <= box.position.y + 1e-7 || anchor.y >= bottom(box) - 1e-7) continue
      const dist = sign > 0 ? box.position.x - anchor.x : anchor.x - right(box)
      if (dist >= -1e-7 && dist < limit) limit = dist
    }
    if (limit < length) {
      if (limit < 2) return null
      return { x: anchor.x + sign * (limit / 2), y: anchor.y }
    }
    return target
  }
  const sign = dy > 0 ? 1 : -1
  for (const box of boxes) {
    if (anchor.x <= box.position.x + 1e-7 || anchor.x >= right(box) - 1e-7) continue
    const dist = sign > 0 ? box.position.y - anchor.y : anchor.y - bottom(box)
    if (dist >= -1e-7 && dist < limit) limit = dist
  }
  if (limit < length) {
    if (limit < 2) return null
    return { x: anchor.x, y: anchor.y + sign * (limit / 2) }
  }
  return target
}

interface HeapItem {
  readonly state: number
  readonly cost: number
}

class MinHeap {
  private readonly items: HeapItem[] = []

  get size(): number {
    return this.items.length
  }

  push(item: HeapItem): void {
    this.items.push(item)
    let idx = this.items.length - 1
    while (idx > 0) {
      const parent = (idx - 1) >> 1
      if (this.items[parent]!.cost <= this.items[idx]!.cost) break
      const tmp = this.items[parent]!
      this.items[parent] = this.items[idx]!
      this.items[idx] = tmp
      idx = parent
    }
  }

  pop(): HeapItem | undefined {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last
      let idx = 0
      const len = this.items.length
      for (;;) {
        const left = idx * 2 + 1
        const rightIdx = left + 1
        let smallest = idx
        if (left < len && this.items[left]!.cost < this.items[smallest]!.cost) smallest = left
        if (rightIdx < len && this.items[rightIdx]!.cost < this.items[smallest]!.cost)
          smallest = rightIdx
        if (smallest === idx) break
        const tmp = this.items[idx]!
        this.items[idx] = this.items[smallest]!
        this.items[smallest] = tmp
        idx = smallest
      }
    }
    return top
  }
}

// 仅在直接绕行都受阻时使用。按障碍物边界缝隙建加权正交网格，以 Dijkstra 寻最短最少折路径并禁止 180° 折返。
function gapRoute(
  start: Point,
  end: Point,
  boxes: readonly Obstacle[],
  blocked: readonly Obstacle[],
  normal: 'x' | 'y',
  shift: number,
  clearance: number,
  startDir?: GridDir,
  endDir?: GridDir,
): Point[] | undefined {
  if (Math.abs(start.x - end.x) < 0.01 && Math.abs(start.y - end.y) < 0.01) {
    return [start]
  }
  // 拐入多折通道时优先在分配侧寻找可容纳标签的路线。仅为挡住原路线的卡片
  // 增加横向或纵向留白，不能封住端点附近原本狭窄的进出口。
  // 当指定起止法向约束时始终优先保持方向约束，全失败后交由调用方回退到无引线路径，杜绝在引线处形成 180° 折返。
  let remaining = 8192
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
    const preferred = search(padded, shift, startDir, endDir)
    if (preferred) return preferred
    if (shift && blocked.length) {
      const tight = search(boxes, shift, startDir, endDir)
      if (tight) return tight
    }
  }
  return search(boxes, 0, startDir, endDir)

  function search(
    obstacles: readonly Obstacle[],
    side: number,
    initialDir?: GridDir,
    finalDir?: GridDir,
  ): Point[] | undefined {
    const along = normal === 'x' ? 'y' : 'x'
    const center = (start[along] + end[along]) / 2
    const half = Math.abs(end[along] - start[along]) / 2
    const radius = Math.max(half - 48, half / 2)
    const lane = (start[normal] + end[normal]) / 2 + side

    function lanes(axis: 'x' | 'y') {
      const extent = axis === 'x' ? right : bottom
      const edges = [
        ...new Set(obstacles.flatMap((box) => [box.position[axis], extent(box)])),
      ].sort((a, b) => a - b)
      const values = new Set([start[axis], end[axis]])
      if (edges.length > 0) {
        values.add(edges[0]! - 24)
        values.add(edges.at(-1)! + 24)
      }
      for (let i = 1; i < edges.length; i++) values.add((edges[i - 1]! + edges[i]!) / 2)
      if (side && axis === along) {
        values.add(center - radius)
        values.add(center + radius)
      }
      const sorted = [...values].sort((a, b) => a - b)
      const pinned = new Set([start[axis], end[axis]])
      const compact: number[] = []
      for (const value of sorted) {
        const prev = compact.at(-1)
        if (prev === undefined || value - prev >= 0.5) {
          compact.push(value)
        } else if (pinned.has(value)) {
          if (pinned.has(prev)) compact.push(value)
          else compact[compact.length - 1] = value
        }
      }
      return compact
    }

    // 两端各留至多 48px 从锚点穿过窄缝。错位时只对穿过中段的线段分侧，
    // 不能只过滤网格点，否则两条线都会选端点之间的同一条走廊。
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
    const cols = xs.length
    const rows = ys.length
    const index = (p: Point) => ys.indexOf(p.y) * cols + xs.indexOf(p.x)
    const point = (id: number) => ({ x: xs[id % cols]!, y: ys[Math.floor(id / cols)]! })
    const first = index(start),
      last = index(end)
    if (first < 0 || last < 0) return undefined

    const startSlot = initialDir ?? 4
    const startState = first * 5 + startSlot
    const heap = new MinHeap()
    const dist = new Map<number, number>([[startState, 0]])
    const previous = new Map<number, number>([[startState, -1]])
    heap.push({ state: startState, cost: 0 })

    // 状态编码为 nodeId * 5 + incomingDirSlot（0..3 为四方向，4 为无约束起点）
    while (heap.size > 0 && remaining > 0) {
      const current = heap.pop()!
      const bestCost = dist.get(current.state)
      if (bestCost === undefined || current.cost > bestCost) continue
      remaining--

      const nodeId = Math.floor(current.state / 5)
      const inSlot = current.state % 5
      if (nodeId === last) {
        const path: Point[] = []
        for (let cursor = current.state; cursor !== -1; cursor = previous.get(cursor)!) {
          const p = point(Math.floor(cursor / 5))
          const q = path.at(-1),
            r = path.at(-2)
          if (q && r && ((p.x === q.x && q.x === r.x) || (p.y === q.y && q.y === r.y))) path.pop()
          path.push(p)
        }
        return path.reverse()
      }

      const a = point(nodeId)
      const col = nodeId % cols
      const row = Math.floor(nodeId / cols)
      const neighbors: Array<readonly [number, GridDir]> = []
      if (col + 1 < cols) neighbors.push([nodeId + 1, 0])
      if (col - 1 >= 0) neighbors.push([nodeId - 1, 1])
      if (row + 1 < rows) neighbors.push([nodeId + cols, 2])
      if (row - 1 >= 0) neighbors.push([nodeId - cols, 3])

      for (const [nextId, nextDir] of neighbors) {
        // 严禁 180° 原路折返（含起点引线处的反向刺突）
        if (inSlot < 4 && nextDir === oppositeDir(inSlot as GridDir)) continue
        // 到达终点引线点时禁止从终点反方向冲入，防止在入口引线处形成 180° 折返
        if (nextId === last && finalDir !== undefined && nextDir === oppositeDir(finalDir)) continue
        const b = point(nextId)
        if (wrongSide(a, b) || obstacles.some((box) => segmentCrossesShape(a, b, box))) continue

        const stepLen = Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
        const bendCost = inSlot < 4 && inSlot !== nextDir ? BEND_PENALTY : 0
        const endBendCost =
          nextId === last && finalDir !== undefined && nextDir !== finalDir ? BEND_PENALTY : 0
        const nextCost = current.cost + stepLen + bendCost + endBendCost
        const nextState = nextId * 5 + nextDir
        const known = dist.get(nextState)
        if (known === undefined || nextCost < known) {
          dist.set(nextState, nextCost)
          previous.set(nextState, current.state)
          heap.push({ state: nextState, cost: nextCost })
        }
      }
    }
    return undefined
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

/** 相交的边可能共享一个中点。以不可变画布快照为单位排一次标签，避免绘制顺序影响编辑器位置。 */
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

/** 只平移两个折点。跨过共线中间点检查完整走廊边界，保证不引发引线反向或穿过其他节点。 */
function availableChannel(
  points: readonly Point[],
  index: number,
  prevCorner: Point,
  nextCorner: Point,
  axis: 'x' | 'y',
  occupied: readonly Channel[],
  obstacles: readonly CanvasElement[],
) {
  const a = points[index]!,
    b = points[index + 1]!
  const tryDelta = (delta: number, minGap: number): number | undefined => {
    for (const value of [a[axis] + delta, a[axis] - delta]) {
      if (occupied.some((lane) => Math.abs(value - lane.position) < minGap)) continue
      const dPrev = (value - prevCorner[axis]) * (a[axis] - prevCorner[axis])
      const dNext = (value - nextCorner[axis]) * (a[axis] - nextCorner[axis])
      if (dPrev <= 0 || dNext <= 0) continue
      if (Math.abs(value - prevCorner[axis]) < 4 || Math.abs(value - nextCorner[axis]) < 4) continue
      const first = { ...a, [axis]: value }
      const second = { ...b, [axis]: value }
      const blocked = obstacles.some(
        (n) =>
          segmentCrossesShape(prevCorner, first, n) ||
          segmentCrossesShape(first, second, n) ||
          segmentCrossesShape(second, nextCorner, n),
      )
      if (!blocked) return value
    }
    return undefined
  }

  for (let slot = 1; slot <= occupied.length + 1; slot++) {
    const found = tryDelta(14 * slot, 12)
    if (found !== undefined) return found
  }
  const tight = tryDelta(10, 8)
  if (tight !== undefined) return tight
  return a[axis]
}

/** 同一节点侧面进出的边与跨轴共享同一走廊的平行中段，均按文档顺序就近分轨避免共线重叠。 */
function separateChannels(
  paths: Map<ConnectorElement, readonly Point[]>,
  map: ElementMap,
  all: CanvasElement[],
) {
  const reserved = new Map<string, Channel[]>()
  const globalReserved: Record<'x' | 'y', Channel[]> = { x: [], y: [] }
  const nodes = all.filter(
    (n) =>
      n.type !== 'connector' && n.type !== 'scene' && (!n.sceneId || isBranchScene(map[n.sceneId])),
  )
  for (const [edge, path] of paths) {
    if (path.length < 4 || (edge.style.pathStyle === 'bezier' && !isDetour(path))) continue
    const from = map[edge.fromId]!
    const to = map[edge.toId]!
    const points = [...path]
    let mutated = false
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
      let prevIdx = i - 1
      while (prevIdx > 0 && points[prevIdx - 1]![along] === a[along]) prevIdx--
      let nextIdx = i + 2
      while (nextIdx < points.length - 1 && points[nextIdx + 1]![along] === b[along]) nextIdx++
      const prevCorner = points[prevIdx]!
      const nextCorner = points[nextIdx]!

      const start = Math.min(a[along], b[along])
      const end = Math.max(a[along], b[along])
      const lanes: Channel[][] = [globalReserved[axis]]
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
        position = availableChannel(points, i, prevCorner, nextCorner, axis, occupied, obstacles)
        if (position !== a[axis]) {
          points[i] = { ...a, [axis]: position }
          points[i + 1] = { ...b, [axis]: position }
          // 将夹在 prevCorner/nextCorner 与新折点之间的共线引线点收束到单调区间内
          const prevMin = Math.min(prevCorner[axis], position)
          const prevMax = Math.max(prevCorner[axis], position)
          for (let k = prevIdx + 1; k < i; k++) {
            const clamped = Math.max(prevMin, Math.min(prevMax, points[k]![axis]))
            points[k] = { ...points[k]!, [axis]: clamped }
          }
          const nextMin = Math.min(nextCorner[axis], position)
          const nextMax = Math.max(nextCorner[axis], position)
          for (let k = i + 2; k < nextIdx; k++) {
            const clamped = Math.max(nextMin, Math.min(nextMax, points[k]![axis]))
            points[k] = { ...points[k]!, [axis]: clamped }
          }
          mutated = true
        }
      }
      for (const lane of lanes) lane.push({ position, start, end })
    }
    if (mutated) {
      // 去除夹紧共线中间点后可能产生的相邻重合顶点，确保渲染器拐角圆角半径正常
      const cleaned: Point[] = []
      for (const p of points) {
        const prev = cleaned.at(-1)
        if (prev && Math.abs(p.x - prev.x) < 1e-6 && Math.abs(p.y - prev.y) < 1e-6) continue
        cleaned.push(p)
      }
      detours.add(cleaned)
      paths.set(edge, cleaned)
    }
  }
}

/** 只有标签在所有位置均会被后画的连线盖住时才将其提到上层，不更改文档顺序。 */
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
      edge.style.pathStyle === 'bezier' &&
      !isDetour(path) &&
      path.length > 2 &&
      path.length % 2 === 1
        ? path[(path.length - 1) / 2]!
        : polylineMidpoint(path)
    const free = (box: Box) =>
      !obstacles.some((n) => boxOverlapsShape(box, n, 2)) &&
      !reserved.some((n) => overlaps(box, n, 4))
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
  const intersects = (path: readonly Point[], box: Obstacle) =>
    path.some((p, i) => i > 0 && segmentCrossesShape(path[i - 1]!, p, box))
  // 菱形与圆形使用精确边界求交，保留为端点障碍防止绕行穿体；仅显式 center 锚点不作为外阻挡。
  const endpoints = [from, to].filter((_, i) => {
    const anchor = i === 0 ? edge.fromAnchor : edge.toAnchor
    return anchor !== 'center'
  })
  const blocked = obstacles.filter((n) => intersects(points, n))
  const nodes = [from, to, ...obstacles]
  const labelFits = (path: readonly Point[]) => {
    if (!edge.text) return true
    const mid =
      path === points &&
      edge.style.pathStyle === 'bezier' &&
      !isDetour(path) &&
      path.length > 2 &&
      path.length % 2 === 1
        ? path[(path.length - 1) / 2]!
        : polylineMidpoint(path)
    const { x, y, width, height } = connectorLabelBox({ x: 0, y: 0 }, edge.text)
    const fits = (p: Point) => {
      const label = { position: { x: p.x + x, y: p.y + y }, size: { width, height } }
      return !nodes.some((n) => boxOverlapsShape(label, n, 2))
    }
    return nearestLabelPoint(path, mid, width, fits) !== undefined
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
  // 折返或受阻时从安全外扩点出发，障碍贴近锚点时自动收缩引线长度以保留锚点法向。
  const boxes: Obstacle[] = [...endpoints, ...obstacles]
  const rawExit = base[1]!,
    rawEntry = base.at(-2)!
  const hasConcreteAnchors =
    isConcreteConnectorSide(edge.fromAnchor) && isConcreteConnectorSide(edge.toAnchor)
  const safeExit = base.length >= 4 ? clampedStub(a, rawExit, boxes) : null
  const safeEntry = base.length >= 4 ? clampedStub(b, rawEntry, boxes) : null
  const exit = safeExit ?? rawExit
  const entry = safeEntry ?? rawEntry
  const exitDir = segmentDir(a, exit)
  const entryDir = segmentDir(entry, b)
  const anchored =
    !offset &&
    base.length >= 4 &&
    hasConcreteAnchors &&
    safeExit !== null &&
    safeEntry !== null &&
    !boxes.some((n) => segmentCrossesShape(a, exit, n) || segmentCrossesShape(entry, b, n))
  const foldsBack = endpoints.some((n) => intersects(base, n))
  const straight =
    anchored &&
    !foldsBack &&
    blocked.length > 0 &&
    base.every((p) => (horizontal ? p.y === a.y : p.x === a.x))
  if (anchored && !straight && (blocked.length > 0 || foldsBack)) {
    const middle = gapRoute(
      exit,
      entry,
      boxes,
      blocked,
      horizontal ? 'y' : 'x',
      0,
      0,
      exitDir,
      entryDir,
    )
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
  const labelOnlyDetour = !blocked.length && !foldsBack && !offset
  const baseLen = polylineLength(points)
  const localSpan = Math.max(from.size.width, to.size.width, from.size.height, to.size.height)
  const maxLabelDetourLen = baseLen + localSpan + width + 240
  const localLeft = Math.min(from.position.x, to.position.x) - width - 160
  const localRight = Math.max(right(from), right(to)) + width + 160
  const localTop = Math.min(from.position.y, to.position.y) - width - 160
  const localBottom = Math.max(bottom(from), bottom(to)) + width + 160
  const withinLocalBudget = (candidate: readonly Point[]) => {
    if (!labelOnlyDetour) return true
    if (polylineLength(candidate) > maxLabelDetourLen) return false
    return candidate.every(
      (p) => p.x >= localLeft && p.x <= localRight && p.y >= localTop && p.y <= localBottom,
    )
  }
  const respectsConcretePorts = (candidate: readonly Point[]) => {
    if (!hasConcreteAnchors || candidate.length < 2) return true
    const firstDir = segmentDir(candidate[0]!, candidate[1]!)
    const lastDir = segmentDir(candidate.at(-2)!, candidate.at(-1)!)
    return firstDir === exitDir && lastDir === entryDir
  }

  const candidates: Point[][] = []
  // 首选两端主轴的近端走廊。端点错位时，另一方向可能是唯一不会切入卡片的路线。
  const laneSpacing = (alongX: boolean) => (alongX ? 32 : Math.max(32, width + 8))
  for (const alongX of [horizontal, !horizontal]) {
    const lane = (v: number) => {
      // 同行或同列受阻时在两端引线后立即转弯，保持原直线中段的空白可交互。
      const keepStubs =
        straight ||
        (anchored &&
          (alongX ? exitDir !== undefined && exitDir >= 2 : exitDir !== undefined && exitDir < 2))
      const first = keepStubs ? exit : a
      const last = keepStubs ? entry : b
      const bends = alongX
        ? [
            { x: first.x, y: v },
            { x: last.x, y: v },
          ]
        : [
            { x: v, y: first.y },
            { x: v, y: last.y },
          ]
      return keepStubs ? [a, first, ...bends, last, b] : [a, ...bends, b]
    }
    const spacing = laneSpacing(alongX)
    const shift = offset * spacing
    if (offset && alongX === horizontal)
      candidates.push(lane((alongX ? a.y + b.y : a.x + b.x) / 2 + shift))
    const clearance = (alongX ? 24 : Math.max(24, width / 2 + 8)) + Math.abs(shift)
    for (const group of [
      [from, to, ...blocked],
      [from, to, ...obstacles],
    ]) {
      const low = Math.min(...group.map((n) => (alongX ? n.position.y : n.position.x))) - clearance
      const high = Math.max(...group.map((n) => (alongX ? bottom(n) : right(n)))) + clearance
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
    if (labelOnlyDetour && (!withinLocalBudget(candidate) || !respectsConcretePorts(candidate)))
      continue
    fallback ??= candidate
    if (labelFits(candidate)) {
      detours.add(candidate)
      return candidate
    }
  }
  // 仅为避让标签却无满足局部预算与锚点法向的路线时，保留干净的原路径交由 placeLabels 就近摆放。
  if (labelOnlyDetour) return points
  const clearance = width || offset ? (horizontal ? 24 : Math.max(24, width / 2 + 8)) : 0
  const autoStubRoute = (): Point[] | undefined => {
    if (anchored) return undefined
    const autoExitDir = anchorOutwardDir(a, from)
    const autoToOutDir = anchorOutwardDir(b, to)
    if (autoExitDir === undefined || autoToOutDir === undefined) return undefined
    const autoEntryDir = oppositeDir(autoToOutDir)
    const stubExit = clampedStub(a, stepFromAnchor(a, autoExitDir, 24), boxes)
    const stubEntry = clampedStub(b, stepFromAnchor(b, autoToOutDir, 24), boxes)
    if (
      stubExit === null ||
      stubEntry === null ||
      boxes.some((n) => segmentCrossesShape(a, stubExit, n) || segmentCrossesShape(stubEntry, b, n))
    )
      return undefined
    const middle = gapRoute(
      stubExit,
      stubEntry,
      boxes,
      blocked,
      horizontal ? 'y' : 'x',
      offset * laneSpacing(horizontal),
      clearance,
      autoExitDir,
      autoEntryDir,
    )
    return middle ? [a, ...middle, b] : undefined
  }
  const routed =
    fallback ??
    (anchored
      ? (() => {
          const middle = gapRoute(
            exit,
            entry,
            boxes,
            blocked,
            horizontal ? 'y' : 'x',
            offset * laneSpacing(horizontal),
            clearance,
            exitDir,
            entryDir,
          )
          return middle ? [a, ...middle, b] : undefined
        })()
      : autoStubRoute()) ??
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
  detours.add(routed)
  return routed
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

/** 检测连线路径长度是否相对端点曼哈顿距离和端点尺度严重超长。 */
export function isExtremeConnectorDetour(points: readonly Point[], from?: Box, to?: Box): boolean {
  if (points.length < 2) return false
  const start = points[0]!
  const end = points.at(-1)!
  const manhattan = Math.abs(end.x - start.x) + Math.abs(end.y - start.y)
  let routed = 0
  for (let i = 1; i < points.length; i++) {
    routed += Math.abs(points[i]!.x - points[i - 1]!.x) + Math.abs(points[i]!.y - points[i - 1]!.y)
  }
  const endpointSpan =
    from && to ? Math.max(from.size.width, from.size.height, to.size.width, to.size.height) : 0
  const minExcess = Math.max(400, endpointSpan + 120)
  return routed > Math.max(4 * manhattan, manhattan + minExcess) && routed - manhattan > minExcess
}
