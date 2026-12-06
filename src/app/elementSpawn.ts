/**
 * 新建元素落点计算: 把「工具条新建的元素放在哪」抽成无 DOM 依赖的纯函数。
 *
 * 规格依据: openspec/changes/viewport-centered-element-spawn/specs/canvas-interactions/spec.md
 * 设计依据: openspec/changes/viewport-centered-element-spawn/design.md
 *
 * 核心规则:
 * 1. 无选中元素: 以视口可视区域中心(经 pan / scale 反算)为基准, 夹取在画板内
 * 2. 有选中元素: 贴选中元素正下方, 下方不可用时依次改放右侧等相邻位置
 * 3. 级联避让: 与既有节点元素互不相交, 只依据画板上实际存在的占位判定
 * 4. 视图揭示: 落点因夹取而偏移或未完整可见时, 给出让新元素居中所需的视图平移量
 */

import type { CanvasElement, Point, Size } from '../shared/element'
import type { BoundingBox } from '../shared/geometry'

/** 新元素与选中元素、相邻元素之间保留的间距(画板坐标) */
const SPAWN_GAP = 24

/** 级联避让向外搜索的最大圈数, 超出后走兜底, 保证函数必然终止 */
const SPAWN_MAX_RING = 12

/** 包围盒相交判定与可视判定的容差, 避免取整后的边缘接触被误判 */
const EPSILON = 0.5

/** 构造视口投影所需的实时测量值(页面坐标, CSS px), 由界面层读取布局后传入 */
export interface SpawnViewportSource {
  /** 舞台矩形(含内边距) */
  readonly stageRect: BoundingBox
  /** 舞台上下内边距, 即顶部视口工具条与底部工具岛预留的占位 */
  readonly paddingTop: number
  readonly paddingBottom: number
  /** 画板 (0,0) 在未应用平移缩放时的页面坐标 */
  readonly canvasOrigin: Point
  /** 画板变换原点相对画板 (0,0) 的偏移(未缩放的 CSS px) */
  readonly transformOrigin: Point
  /** 当前视口平移(CSS px)与缩放比例 */
  readonly pan: Point
  readonly scale: number
}

/** 折算后的视口投影: 画板坐标与页面坐标之间的映射及可视区域 */
export interface SpawnViewport {
  /** 缩放比例 */
  readonly scale: number
  /** 画板 (0,0) 在当前平移缩放下的页面坐标 */
  readonly origin: Point
  /** 可视区域(舞台内容区, 已扣除悬浮工具占位) */
  readonly visible: BoundingBox
}

export interface ElementSpawnRequest {
  /** 视口投影; 无法测量布局时传 null, 回退为画板中心 */
  readonly viewport: SpawnViewport | null
  /** 画板尺寸(画板坐标) */
  readonly canvasSize: Size
  /** 新元素尺寸(画板坐标) */
  readonly size: Size
  /** 既有节点元素的包围盒(画板坐标) */
  readonly obstacles?: readonly BoundingBox[]
  /** 选中节点的包围盒(画板坐标); 未选中节点时为 null 或缺省 */
  readonly anchor?: BoundingBox | null
}

export interface ElementSpawnResult {
  /** 新元素左上角(画板坐标, 已取整并夹取在画板内) */
  readonly position: Point
  /** 为让新元素完整可见所需的视图平移量(CSS px, 直接累加到当前平移上); 已可见时为 0 */
  readonly panDelta: Point
}

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value)
}

function isValidBox(box: BoundingBox | null | undefined): box is BoundingBox {
  return (
    box !== null &&
    box !== undefined &&
    isFiniteNumber(box.x) &&
    isFiniteNumber(box.y) &&
    isFiniteNumber(box.width) &&
    isFiniteNumber(box.height) &&
    box.width >= 0 &&
    box.height >= 0
  )
}

function centerOf(box: BoundingBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 把元素左上角夹取到画板内; 元素比画板还大时贴左上角(与画布拖拽夹取规则一致) */
export function clampSpawnOrigin(point: Point, size: Size, canvasSize: Size): Point {
  const safeX = isFiniteNumber(point.x) ? point.x : 0
  const safeY = isFiniteNumber(point.y) ? point.y : 0
  const maxX = Math.max(0, canvasSize.width - size.width)
  const maxY = Math.max(0, canvasSize.height - size.height)
  return { x: Math.min(Math.max(0, safeX), maxX), y: Math.min(Math.max(0, safeY), maxY) }
}

function boxAt(origin: Point, size: Size): BoundingBox {
  return { x: origin.x, y: origin.y, width: size.width, height: size.height }
}

/** 两个包围盒是否存在面积上的重叠(仅边缘接触不算) */
function boxesOverlap(left: BoundingBox, right: BoundingBox): boolean {
  return (
    left.x < right.x + right.width - EPSILON &&
    left.x + left.width > right.x + EPSILON &&
    left.y < right.y + right.height - EPSILON &&
    left.y + left.height > right.y + EPSILON
  )
}

function overlapsAny(box: BoundingBox, others: readonly BoundingBox[]): boolean {
  return others.some((other) => boxesOverlap(box, other))
}

/**
 * 把舞台与画板的实时布局折算成视口投影。
 *
 * 画板变换为 translate(pan) scale(scale), 原点在 transformOrigin, 因此画板点 p 的页面坐标为
 * origin + pan + scale * (p - origin)。舞台尺寸或缩放非正(无布局环境)时返回 null。
 */
export function buildSpawnViewport(source: SpawnViewportSource): SpawnViewport | null {
  const { stageRect, canvasOrigin, transformOrigin, pan, scale } = source
  if (!isValidBox(stageRect) || stageRect.width <= 0 || stageRect.height <= 0) return null
  if (!isFiniteNumber(scale) || scale <= 0) return null
  if (
    !isFiniteNumber(canvasOrigin.x) ||
    !isFiniteNumber(canvasOrigin.y) ||
    !isFiniteNumber(transformOrigin.x) ||
    !isFiniteNumber(transformOrigin.y) ||
    !isFiniteNumber(pan.x) ||
    !isFiniteNumber(pan.y)
  ) {
    return null
  }

  // 内边距非法时按 0 处理; 扣除后剩余高度不足则退回整个舞台
  const normalizePadding = (value: number): number =>
    isFiniteNumber(value) && value > 0 ? value : 0
  const paddingTop = normalizePadding(source.paddingTop)
  const paddingBottom = normalizePadding(source.paddingBottom)
  const visibleHeight = stageRect.height - paddingTop - paddingBottom
  const visible =
    visibleHeight > 0
      ? {
          x: stageRect.x,
          y: stageRect.y + paddingTop,
          width: stageRect.width,
          height: visibleHeight,
        }
      : stageRect

  return {
    scale,
    origin: {
      x: canvasOrigin.x + transformOrigin.x + pan.x - scale * transformOrigin.x,
      y: canvasOrigin.y + transformOrigin.y + pan.y - scale * transformOrigin.y,
    },
    visible,
  }
}

function canvasToScreen(viewport: SpawnViewport, point: Point): Point {
  return {
    x: viewport.origin.x + viewport.scale * point.x,
    y: viewport.origin.y + viewport.scale * point.y,
  }
}

function screenToCanvas(viewport: SpawnViewport, point: Point): Point {
  return {
    x: (point.x - viewport.origin.x) / viewport.scale,
    y: (point.y - viewport.origin.y) / viewport.scale,
  }
}

function roundPoint(point: Point): Point {
  return { x: Math.round(point.x), y: Math.round(point.y) }
}

/** 候选位置的方向类别, 数值即尝试顺序: 先下方, 再右侧, 再右下…… */
function directionRank(column: number, row: number): number {
  if (column === 0) return row > 0 ? 0 : 5
  if (row === 0) return column > 0 ? 1 : 3
  if (row > 0) return column > 0 ? 2 : 4
  return column > 0 ? 6 : 7
}

interface CascadeCell {
  readonly column: number
  readonly row: number
  readonly ring: number
  readonly rank: number
  readonly distance: number
}

/**
 * 预生成级联候选格(相对基准位置的下标格): 第 1 圈为紧邻基准的 8 个方向, 之后逐圈向外。
 * 同一圈内按「方向类别 → 离基准的距离 → 下标」排序, 保证顺序确定。
 */
const CASCADE_CELLS: readonly CascadeCell[] = (() => {
  const cells: CascadeCell[] = []
  for (let ring = 1; ring <= SPAWN_MAX_RING; ring += 1) {
    for (let row = -ring; row <= ring; row += 1) {
      for (let column = -ring; column <= ring; column += 1) {
        if (Math.max(Math.abs(column), Math.abs(row)) !== ring) continue
        cells.push({
          column,
          row,
          ring,
          rank: directionRank(column, row),
          distance: column * column + row * row,
        })
      }
    }
  }
  cells.sort(
    (left, right) =>
      left.ring - right.ring ||
      left.rank - right.rank ||
      left.distance - right.distance ||
      left.row - right.row ||
      left.column - right.column,
  )
  return cells
})()

/** 候选格左上角相对基准位置的偏移: 第 1 格贴着基准包围盒, 之后按新元素尺寸加间距外推 */
function cellOffset(cell: CascadeCell, base: BoundingBox, size: Size): Point {
  const stepX = size.width + SPAWN_GAP
  const stepY = size.height + SPAWN_GAP
  const alongX =
    cell.column === 0
      ? 0
      : cell.column > 0
        ? base.width + SPAWN_GAP + (cell.column - 1) * stepX
        : -(size.width + SPAWN_GAP) + (cell.column + 1) * stepX
  const alongY =
    cell.row === 0
      ? 0
      : cell.row > 0
        ? base.height + SPAWN_GAP + (cell.row - 1) * stepY
        : -(size.height + SPAWN_GAP) + (cell.row + 1) * stepY
  return { x: alongX, y: alongY }
}

/** 文本 / 图形 / 图片参与占位判定; 连线与场景容器不占位 */
function isSpawnNode(element: CanvasElement): boolean {
  return element.type !== 'connector' && element.type !== 'scene'
}

/** 收集画板上参与占位判定的节点元素包围盒(画板坐标) */
export function collectSpawnObstacles(elements: readonly CanvasElement[]): BoundingBox[] {
  return elements
    .filter(isSpawnNode)
    .map((element) => boxAt(element.position, element.size))
    .filter(isValidBox)
}

/**
 * 选中节点的整体包围盒(多选取并集); 未选中任何节点(或只选中连线)时返回 null。
 * 传入的元素集合只应为当前仍存在于画板上的元素, 已被撤销的选中项自然被忽略。
 */
export function resolveSpawnAnchor(
  selectedIds: readonly string[],
  elements: readonly CanvasElement[],
): BoundingBox | null {
  const selected = new Set(selectedIds)
  let union: BoundingBox | null = null
  for (const element of elements) {
    if (!selected.has(element.id) || !isSpawnNode(element)) continue
    const box = boxAt(element.position, element.size)
    if (!isValidBox(box)) continue
    union =
      union === null
        ? box
        : {
            x: Math.min(union.x, box.x),
            y: Math.min(union.y, box.y),
            width: Math.max(union.x + union.width, box.x + box.width) - Math.min(union.x, box.x),
            height: Math.max(union.y + union.height, box.y + box.height) - Math.min(union.y, box.y),
          }
  }
  return union
}

/**
 * 计算工具条新建元素的落点。
 *
 * 基准位置: 有选中节点时为其正下方(左对齐), 否则以可视区域中心居中(无布局时为画板中心)。
 * 基准位置与每个候选位置都先夹取到画板内再判断相交; 全部候选被占用时先退让为只避开
 * 选中节点, 最后才允许落在基准位置上。返回值附带让新元素完整可见所需的视图平移量。
 */
export function resolveElementSpawn(request: ElementSpawnRequest): ElementSpawnResult {
  const { canvasSize, size, viewport } = request
  const anchor = isValidBox(request.anchor) ? request.anchor : null
  const obstacles = (request.obstacles ?? []).filter(isValidBox)
  const clamped = (origin: Point): BoundingBox =>
    boxAt(clampSpawnOrigin(origin, size, canvasSize), size)

  let base: BoundingBox
  // 基准位置是否被画板边界挤走(仅无选中节点时可能出现: 视口中心落在画板之外)
  let displaced = false
  if (anchor !== null) {
    base = clamped({ x: anchor.x, y: anchor.y + anchor.height + SPAWN_GAP })
  } else {
    const target =
      viewport === null
        ? { x: canvasSize.width / 2, y: canvasSize.height / 2 }
        : screenToCanvas(viewport, centerOf(viewport.visible))
    const ideal = roundPoint({ x: target.x - size.width / 2, y: target.y - size.height / 2 })
    const origin = clampSpawnOrigin(ideal, size, canvasSize)
    displaced = origin.x !== ideal.x || origin.y !== ideal.y
    base = boxAt(origin, size)
  }

  const selectionBoxes = anchor === null ? [] : [anchor]
  const everything = [...selectionBoxes, ...obstacles]

  // 逐个尝试(基准位置优先, 之后逐圈外扩): 夹取后位置相同的候选只判一次
  const findFree = (avoid: readonly BoundingBox[]): Point | null => {
    const tried = new Set<string>()
    const tryOrigin = (origin: Point): Point | null => {
      const box = clamped(origin)
      const key = `${box.x},${box.y}`
      if (tried.has(key)) return null
      tried.add(key)
      return overlapsAny(box, avoid) ? null : { x: box.x, y: box.y }
    }
    const baseHit = tryOrigin({ x: base.x, y: base.y })
    if (baseHit !== null) return baseHit
    for (const cell of CASCADE_CELLS) {
      const offset = cellOffset(cell, base, size)
      const hit = tryOrigin({ x: base.x + offset.x, y: base.y + offset.y })
      if (hit !== null) return hit
    }
    return null
  }

  let position = findFree(everything)
  if (position === null && anchor !== null) {
    // 画板已满: 至少保证不遮挡选中节点
    position = findFree(selectionBoxes)
  }
  if (position === null) {
    position = { x: base.x, y: base.y }
  }

  // 视图揭示: 基准被画板边界挤走, 或新元素没有完整落在可视区域内时, 平移到可视区域中心
  let panDelta: Point = { x: 0, y: 0 }
  if (viewport !== null) {
    const screenBoxTopLeft = canvasToScreen(viewport, position)
    const screenBoxBottomRight = canvasToScreen(viewport, {
      x: position.x + size.width,
      y: position.y + size.height,
    })
    const visible = viewport.visible
    const contained =
      screenBoxTopLeft.x >= visible.x - EPSILON &&
      screenBoxTopLeft.y >= visible.y - EPSILON &&
      screenBoxBottomRight.x <= visible.x + visible.width + EPSILON &&
      screenBoxBottomRight.y <= visible.y + visible.height + EPSILON
    if (displaced || !contained) {
      const target = centerOf(visible)
      panDelta = roundPoint({
        x: target.x - (screenBoxTopLeft.x + screenBoxBottomRight.x) / 2,
        y: target.y - (screenBoxTopLeft.y + screenBoxBottomRight.y) / 2,
      })
    }
  }

  return { position, panDelta }
}
