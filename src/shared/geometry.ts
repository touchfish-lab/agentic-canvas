/**
 * 共享几何算法库(任务 6.2, A7, M1-F)
 *
 * 规范依据: openspec/changes/m1-vertical-slice/specs/canvas-rendering/spec.md
 * 设计依据: openspec/changes/m1-vertical-slice/design.md (M1-F)
 * 职责归属: 成员 A 主笔, 供 A 线渲染、B 线上下文构建与 C 线布局工具共用
 *
 * 核心约定:
 * 1. 全部为纯函数, 无状态、无副作用, 可在 node 与浏览器环境直接运行
 * 2. connector auto 锚点 = 两端元素中心连线与元素几何边界求交(收敛会议题 3 方案 b)
 * 3. 边界形状三类: 矩形(text 及默认)、椭圆(shapeKind circle)、菱形(shapeKind diamond);
 *    triangle 以外接包围盒矩形近似(M1 渲染精度要求内)
 */

import type { AnchorPosition, CanvasElement, Point, ShapeKind, Size } from './element.js'

/** 轴对齐包围盒, x/y 为左上角 */
export interface BoundingBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 求交边界形状类别 */
export type BoundaryShape = 'rectangle' | 'ellipse' | 'diamond'

/** 根据 position 与 size 计算包围盒 */
export function computeBoundingBox(position: Point, size: Size): BoundingBox {
  return { x: position.x, y: position.y, width: size.width, height: size.height }
}

/** 计算元素的包围盒(connector 使用其持久化的投影 bbox) */
export function computeElementBoundingBox(element: CanvasElement): BoundingBox {
  return computeBoundingBox(element.position, element.size)
}

/** 包围盒中心点 */
export function boundingBoxCenter(bbox: BoundingBox): Point {
  return { x: bbox.x + bbox.width / 2, y: bbox.y + bbox.height / 2 }
}

/** 两点欧氏距离 */
export function distanceBetweenPoints(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/**
 * 判定两个包围盒是否重叠
 * @param tolerance 容差, 两盒边缘间距严格小于 tolerance 时视为重叠;
 *                 间距恰好等于 tolerance 不算重叠, tolerance 为 0 时边缘相接不重叠(与测试断言一致, 审查整改 5.3)
 */
export function boundingBoxesOverlap(a: BoundingBox, b: BoundingBox, tolerance = 0): boolean {
  return (
    a.x < b.x + b.width + tolerance &&
    a.x + a.width > b.x - tolerance &&
    a.y < b.y + b.height + tolerance &&
    a.y + a.height > b.y - tolerance
  )
}

/** 最近邻查询结果 */
export interface NearestElement {
  readonly element: CanvasElement
  readonly distance: number
}

/**
 * 查找包围盒中心距离指定点最近的元素(供 B 线上下文构建 NearbyElements 使用)
 * @returns 元素列表为空时返回 null
 */
export function findNearestElement(
  point: Point,
  elements: readonly CanvasElement[],
): NearestElement | null {
  let best: NearestElement | null = null
  for (const element of elements) {
    const distance = distanceBetweenPoints(
      point,
      boundingBoxCenter(computeElementBoundingBox(element)),
    )
    if (best === null || distance < best.distance) {
      best = { element, distance }
    }
  }
  return best
}

/** 图形种类的求交边界形状映射(circle 以椭圆边界求交, triangle 以矩形近似) */
export function boundaryShapeOfShapeKind(shapeKind: ShapeKind): BoundaryShape {
  switch (shapeKind) {
    case 'circle':
      return 'ellipse'
    case 'diamond':
      return 'diamond'
    case 'rectangle':
    case 'triangle':
    case 'hexagon':
    case 'star':
      return 'rectangle'
  }
}

/**
 * 中心连线与包围盒几何边界求交(任务 6.2 核心, 收敛会议题 3 方案 b)
 *
 * 契约: 仅支持 from 为包围盒中心的情形 —— 求从中心出发沿 toward 方向的射线
 * 与指定边界形状的交点。三个公式统一为「沿方向 d 的边界缩放系数 t」:
 * - rectangle: t = min(hw/|dx|, hh/|dy|)(仅对非零分量)
 * - ellipse:   (dx/hw)^2 + (dy/hh)^2 = 1 的正根
 * - diamond:   |dx|/hw + |dy|/hh = 1 的正根
 *
 * 注意: 任意内部点(非中心)的射线求交未实现 —— 上述公式均以中心为原点,
 * 传入偏心内部点会得到错误交点;M2 若需要(如拖拽连线落在图形内部的重定向),
 * 需扩展为一般参数方程求解。当 from 与 toward 重合或包围盒退化(width/height 为 0)时返回 from 本身。
 */
export function intersectBoundingBox(
  from: Point,
  toward: Point,
  bbox: BoundingBox,
  shape: BoundaryShape = 'rectangle',
): Point {
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const hw = bbox.width / 2
  const hh = bbox.height / 2

  if (hw <= 0 || hh <= 0 || (dx === 0 && dy === 0)) {
    return { x: from.x, y: from.y }
  }

  let t: number
  switch (shape) {
    case 'ellipse': {
      const denom = Math.hypot(dx / hw, dy / hh)
      t = denom === 0 ? 0 : 1 / denom
      break
    }
    case 'diamond': {
      const sum = Math.abs(dx) / hw + Math.abs(dy) / hh
      t = sum === 0 ? 0 : 1 / sum
      break
    }
    case 'rectangle': {
      let candidate = Infinity
      if (dx !== 0) candidate = Math.min(candidate, hw / Math.abs(dx))
      if (dy !== 0) candidate = Math.min(candidate, hh / Math.abs(dy))
      t = candidate
      break
    }
  }

  return { x: from.x + dx * t, y: from.y + dy * t }
}

/**
 * 计算元素的锚点坐标
 *
 * - 'auto': 中心连线与元素几何边界求交(默认, 端点不穿入图形)
 * - 'top' | 'right' | 'bottom' | 'left': 对应边中点
 * - 'center': 元素中心
 *
 * @param toward 对端元素中心(auto 模式下决定求交方向)
 */
export function computeAnchorPoint(
  element: CanvasElement,
  anchor: AnchorPosition,
  toward: Point,
): Point {
  const bbox = computeElementBoundingBox(element)
  const center = boundingBoxCenter(bbox)

  switch (anchor) {
    case 'center':
      return center
    case 'top':
      return { x: center.x, y: bbox.y }
    case 'bottom':
      return { x: center.x, y: bbox.y + bbox.height }
    case 'left':
      return { x: bbox.x, y: center.y }
    case 'right':
      return { x: bbox.x + bbox.width, y: center.y }
    case 'auto': {
      let shape: BoundaryShape = 'rectangle'
      if (element.type === 'shape') {
        shape = boundaryShapeOfShapeKind(element.shapeKind)
      }
      return intersectBoundingBox(center, toward, bbox, shape)
    }
  }
}

/** connector 两端点计算结果 */
export interface ConnectorEndpoints {
  readonly from: Point
  readonly to: Point
}

/**
 * 计算 connector 的实际渲染端点(任务 6.2: 端点随两端元素移动自动重算)
 *
 * 双方锚点均沿同一条中心连线计算: 起点用 from 元素边界朝 to 中心求交,
 * 终点用 to 元素边界朝 from 中心求交, 保证两端一致跟随。
 */
export function computeConnectorEndpoints(
  fromElement: CanvasElement,
  toElement: CanvasElement,
  fromAnchor: AnchorPosition = 'auto',
  toAnchor: AnchorPosition = 'auto',
): ConnectorEndpoints {
  const fromCenter = boundingBoxCenter(computeElementBoundingBox(fromElement))
  const toCenter = boundingBoxCenter(computeElementBoundingBox(toElement))
  return {
    from: computeAnchorPoint(fromElement, fromAnchor, toCenter),
    to: computeAnchorPoint(toElement, toAnchor, fromCenter),
  }
}

/** 连接线出口方向 */
export type ConnectorSide = 'top' | 'right' | 'bottom' | 'left'

/** 判定锚点是否为显式四向边锚点 */
export function isConcreteConnectorSide(
  anchor: AnchorPosition | undefined,
): anchor is ConnectorSide {
  return anchor === 'top' || anchor === 'right' || anchor === 'bottom' || anchor === 'left'
}

/**
 * 根据显式锚点或两端相对位置选择出口方向。
 * auto 模式下按元素半宽高归一化比较 |dx|/hw 与 |dy|/hh，与 intersectBoundingBox 的求交边保持一致。
 */
export function resolveConnectorSide(
  element: CanvasElement,
  anchor: AnchorPosition,
  toward: Point,
): ConnectorSide {
  if (isConcreteConnectorSide(anchor)) {
    return anchor
  }
  const bbox = computeElementBoundingBox(element)
  const center = boundingBoxCenter(bbox)
  const dx = toward.x - center.x
  const dy = toward.y - center.y
  const hw = bbox.width / 2
  const hh = bbox.height / 2
  if (hw > 0 && hh > 0) {
    if (Math.abs(dx) * hh >= Math.abs(dy) * hw) return dx >= 0 ? 'right' : 'left'
    return dy >= 0 ? 'bottom' : 'top'
  }
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

/**
 * 结合两端包围盒的实际轴向间距推导成对四向正交锚点。
 * 当两端仅在单一轴向严格分离时（另一轴向存在投影重叠），强制沿分离轴选择出口与入口，
 * 避免宽矩形纵向堆叠错位时误选左右反向锚点。
 */
export function resolveConnectorSides(
  fromElement: CanvasElement,
  toElement: CanvasElement,
): { readonly fromSide: ConnectorSide; readonly toSide: ConnectorSide } {
  const boxFrom = computeElementBoundingBox(fromElement)
  const boxTo = computeElementBoundingBox(toElement)
  const fromCenter = boundingBoxCenter(boxFrom)
  const toCenter = boundingBoxCenter(boxTo)
  const gapX =
    boxFrom.x + boxFrom.width <= boxTo.x
      ? boxTo.x - (boxFrom.x + boxFrom.width)
      : boxTo.x + boxTo.width <= boxFrom.x
        ? boxFrom.x - (boxTo.x + boxTo.width)
        : 0
  const gapY =
    boxFrom.y + boxFrom.height <= boxTo.y
      ? boxTo.y - (boxFrom.y + boxFrom.height)
      : boxTo.y + boxTo.height <= boxFrom.y
        ? boxFrom.y - (boxTo.y + boxTo.height)
        : 0
  if (gapY > 0 && gapX <= 0) {
    return toCenter.y >= fromCenter.y
      ? { fromSide: 'bottom', toSide: 'top' }
      : { fromSide: 'top', toSide: 'bottom' }
  }
  if (gapX > 0 && gapY <= 0) {
    return toCenter.x >= fromCenter.x
      ? { fromSide: 'right', toSide: 'left' }
      : { fromSide: 'left', toSide: 'right' }
  }
  return {
    fromSide: resolveConnectorSide(fromElement, 'auto', toCenter),
    toSide: resolveConnectorSide(toElement, 'auto', fromCenter),
  }
}

/**
 * 判定一对显式对向锚点是否与当前端点坐标方向反转（例如 right->left 但起点在终点右侧）。
 */
export function hasInvertedConcreteAnchors(
  fromElement: CanvasElement,
  toElement: CanvasElement,
  fromAnchor?: AnchorPosition,
  toAnchor?: AnchorPosition,
): boolean {
  if (!isConcreteConnectorSide(fromAnchor) || !isConcreteConnectorSide(toAnchor)) {
    return false
  }
  const { from, to } = computeConnectorEndpoints(fromElement, toElement, fromAnchor, toAnchor)
  if (fromAnchor === 'right' && toAnchor === 'left') return from.x > to.x + 1
  if (fromAnchor === 'left' && toAnchor === 'right') return from.x < to.x - 1
  if (fromAnchor === 'bottom' && toAnchor === 'top') return from.y > to.y + 1
  if (fromAnchor === 'top' && toAnchor === 'bottom') return from.y < to.y - 1
  return false
}

function offsetPoint(point: Point, side: ConnectorSide, distance: number): Point {
  switch (side) {
    case 'top':
      return { x: point.x, y: point.y - distance }
    case 'right':
      return { x: point.x + distance, y: point.y }
    case 'bottom':
      return { x: point.x, y: point.y + distance }
    case 'left':
      return { x: point.x - distance, y: point.y }
  }
}

function dedupePoints(points: readonly Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const last = result.at(-1)
    if (
      last !== undefined &&
      Math.abs(last.x - point.x) < 0.01 &&
      Math.abs(last.y - point.y) < 0.01
    ) {
      continue
    }
    result.push(point)
  }
  return result
}

/**
 * 生成连接线的正交折线控制点。
 *
 * 几何规则:
 * - 两端先沿锚点方向外扩至多 CONNECTOR_GAP;
 * - 对向锚点正向时走中线折返，反向时绕行垂直走廊避免穿过端点内部;
 * - 正交混用优先采用无遮挡单拐角，回退候选同时校验两端包围盒不穿越;
 * - 不做多障碍避让（由 canvas/layout/spatial 的 routeEdge 负责）。
 */
export const CONNECTOR_GAP = 24

function pathPassesThrough(points: readonly Point[], box: BoundingBox): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]
    const end = points[index]
    if (start === undefined || end === undefined) continue
    for (let step = 1; step < 20; step += 1) {
      const ratio = step / 20
      const x = start.x + (end.x - start.x) * ratio
      const y = start.y + (end.y - start.y) * ratio
      if (
        x > box.x + 0.01 &&
        x < box.x + box.width - 0.01 &&
        y > box.y + 0.01 &&
        y < box.y + box.height - 0.01
      ) {
        return true
      }
    }
  }
  return false
}

function pathPassesThroughEither(
  points: readonly Point[],
  boxFrom: BoundingBox,
  boxTo: BoundingBox,
): boolean {
  return pathPassesThrough(points, boxFrom) || pathPassesThrough(points, boxTo)
}

function corridorBetween(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
  fromCoord: number,
  toCoord: number,
  outward: number,
): number {
  if (endA <= startB) return (endA + startB) / 2
  if (endB <= startA) return (endB + startA) / 2
  const low = Math.min(startA, startB) - outward
  const high = Math.max(endA, endB) + outward
  const lowCost = Math.abs(fromCoord - low) + Math.abs(toCoord - low)
  const highCost = Math.abs(fromCoord - high) + Math.abs(toCoord - high)
  return lowCost <= highCost ? low : high
}

export function computeConnectorPathPoints(
  fromElement: CanvasElement,
  toElement: CanvasElement,
  fromAnchor: AnchorPosition = 'auto',
  toAnchor: AnchorPosition = 'auto',
): readonly Point[] {
  const fromCenter = boundingBoxCenter(computeElementBoundingBox(fromElement))
  const toCenter = boundingBoxCenter(computeElementBoundingBox(toElement))
  const fromSide = resolveConnectorSide(fromElement, fromAnchor, toCenter)
  const toSide = resolveConnectorSide(toElement, toAnchor, fromCenter)
  const from = computeAnchorPoint(fromElement, fromAnchor, toCenter)
  const to = computeAnchorPoint(toElement, toAnchor, fromCenter)
  const boxFrom = computeElementBoundingBox(fromElement)
  const boxTo = computeElementBoundingBox(toElement)
  const gapX =
    boxFrom.x + boxFrom.width <= boxTo.x
      ? boxTo.x - (boxFrom.x + boxFrom.width)
      : boxTo.x + boxTo.width <= boxFrom.x
        ? boxFrom.x - (boxTo.x + boxTo.width)
        : 0
  const gapY =
    boxFrom.y + boxFrom.height <= boxTo.y
      ? boxTo.y - (boxFrom.y + boxFrom.height)
      : boxTo.y + boxTo.height <= boxFrom.y
        ? boxFrom.y - (boxTo.y + boxTo.height)
        : 0
  const positiveGaps = [gapX, gapY].filter((gap) => gap > 0)
  const nearestGap = positiveGaps.length === 0 ? 0 : Math.min(...positiveGaps)
  // 间距小于固定外扩量时,外扩点会进入对端 bbox;此时把外扩量压到走廊内。
  const outward = nearestGap > 0 ? Math.min(CONNECTOR_GAP, nearestGap / 2) : CONNECTOR_GAP
  const fromOut = offsetPoint(from, fromSide, outward)
  const toOut = offsetPoint(to, toSide, outward)

  const horizontal = (side: ConnectorSide) => side === 'left' || side === 'right'

  if (horizontal(fromSide) && horizontal(toSide)) {
    const points: Point[] = [from, fromOut]
    const sameDirection = fromSide === toSide
    const inverted =
      !sameDirection &&
      ((fromSide === 'right' && fromOut.x > toOut.x) ||
        (fromSide === 'left' && fromOut.x < toOut.x))
    if (inverted) {
      const midY = corridorBetween(
        boxFrom.y,
        boxFrom.y + boxFrom.height,
        boxTo.y,
        boxTo.y + boxTo.height,
        fromOut.y,
        toOut.y,
        outward,
      )
      points.push({ x: fromOut.x, y: midY }, { x: toOut.x, y: midY })
    } else {
      const midX = sameDirection
        ? fromSide === 'right'
          ? Math.max(fromOut.x, toOut.x) + outward
          : Math.min(fromOut.x, toOut.x) - outward
        : (fromOut.x + toOut.x) / 2
      points.push({ x: midX, y: fromOut.y }, { x: midX, y: toOut.y })
    }
    points.push(toOut, to)
    return dedupePoints(points)
  }

  if (!horizontal(fromSide) && !horizontal(toSide)) {
    const points: Point[] = [from, fromOut]
    const sameDirection = fromSide === toSide
    const inverted =
      !sameDirection &&
      ((fromSide === 'bottom' && fromOut.y > toOut.y) ||
        (fromSide === 'top' && fromOut.y < toOut.y))
    if (inverted) {
      const midX = corridorBetween(
        boxFrom.x,
        boxFrom.x + boxFrom.width,
        boxTo.x,
        boxTo.x + boxTo.width,
        fromOut.x,
        toOut.x,
        outward,
      )
      points.push({ x: midX, y: fromOut.y }, { x: midX, y: toOut.y })
    } else {
      const midY = sameDirection
        ? fromSide === 'bottom'
          ? Math.max(fromOut.y, toOut.y) + outward
          : Math.min(fromOut.y, toOut.y) - outward
        : (fromOut.y + toOut.y) / 2
      points.push({ x: fromOut.x, y: midY }, { x: toOut.x, y: midY })
    }
    points.push(toOut, to)
    return dedupePoints(points)
  }

  if (horizontal(fromSide)) {
    const forwardX = fromSide === 'right' ? to.x > from.x : to.x < from.x
    const forwardY = toSide === 'top' ? from.y < to.y : from.y > to.y
    if (forwardX && forwardY) {
      const corner = { x: to.x, y: from.y }
      if (!pathPassesThroughEither([from, corner, to], boxFrom, boxTo)) {
        const fromStub = offsetPoint(
          from,
          fromSide,
          Math.min(outward, Math.abs(corner.x - from.x) / 2),
        )
        const toStub = offsetPoint(to, toSide, Math.min(outward, Math.abs(corner.y - to.y) / 2))
        return dedupePoints([from, fromStub, corner, toStub, to])
      }
    }
    const midY = corridorBetween(
      boxFrom.y,
      boxFrom.y + boxFrom.height,
      boxTo.y,
      boxTo.y + boxTo.height,
      fromOut.y,
      toOut.y,
      outward,
    )
    const candidates: Point[][] = [
      [{ x: fromOut.x, y: toOut.y }],
      [{ x: toOut.x, y: fromOut.y }],
      [
        { x: fromOut.x, y: midY },
        { x: toOut.x, y: midY },
      ],
    ]
    const safe = candidates.find(
      (candidate) =>
        !pathPassesThroughEither([from, fromOut, ...candidate, toOut, to], boxFrom, boxTo),
    )
    return dedupePoints([from, fromOut, ...(safe ?? candidates[0]!), toOut, to])
  }

  const forwardY = fromSide === 'bottom' ? to.y > from.y : to.y < from.y
  const forwardX = toSide === 'left' ? from.x < to.x : from.x > to.x
  if (forwardY && forwardX) {
    const corner = { x: from.x, y: to.y }
    if (!pathPassesThroughEither([from, corner, to], boxFrom, boxTo)) {
      const fromStub = offsetPoint(
        from,
        fromSide,
        Math.min(outward, Math.abs(corner.y - from.y) / 2),
      )
      const toStub = offsetPoint(to, toSide, Math.min(outward, Math.abs(corner.x - to.x) / 2))
      return dedupePoints([from, fromStub, corner, toStub, to])
    }
  }
  const midX = corridorBetween(
    boxFrom.x,
    boxFrom.x + boxFrom.width,
    boxTo.x,
    boxTo.x + boxTo.width,
    fromOut.x,
    toOut.x,
    outward,
  )
  const candidates: Point[][] = [
    [{ x: toOut.x, y: fromOut.y }],
    [{ x: fromOut.x, y: toOut.y }],
    [
      { x: midX, y: fromOut.y },
      { x: midX, y: toOut.y },
    ],
  ]
  const safe = candidates.find(
    (candidate) =>
      !pathPassesThroughEither([from, fromOut, ...candidate, toOut, to], boxFrom, boxTo),
  )
  return dedupePoints([from, fromOut, ...(safe ?? candidates[0]!), toOut, to])
}
