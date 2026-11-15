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

/** 根据显式锚点或两端相对位置选择出口方向(auto 取主轴方向)。 */
export function resolveConnectorSide(
  element: CanvasElement,
  anchor: AnchorPosition,
  toward: Point,
): ConnectorSide {
  if (anchor === 'top' || anchor === 'right' || anchor === 'bottom' || anchor === 'left') {
    return anchor
  }
  const bbox = computeElementBoundingBox(element)
  const center = boundingBoxCenter(bbox)
  const dx = toward.x - center.x
  const dy = toward.y - center.y
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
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
 * 第一版规则:
 * - 两端先沿锚点方向外扩 CONNECTOR_GAP;
 * - 水平-水平走中线竖直折返,垂直-垂直走中线水平折返;
 * - 水平-垂直直接用一个肘点相接;
 * - 不做障碍物避让;两端包围盒不重叠时保证路径不穿过节点内部。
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
  const points: Point[] = [from, fromOut]

  if (horizontal(fromSide) && horizontal(toSide)) {
    const sameDirection = fromSide === toSide
    const midX = sameDirection
      ? fromSide === 'right'
        ? Math.max(fromOut.x, toOut.x) + outward
        : Math.min(fromOut.x, toOut.x) - outward
      : (fromOut.x + toOut.x) / 2
    points.push({ x: midX, y: fromOut.y }, { x: midX, y: toOut.y })
  } else if (!horizontal(fromSide) && !horizontal(toSide)) {
    const sameDirection = fromSide === toSide
    const midY = sameDirection
      ? fromSide === 'bottom'
        ? Math.max(fromOut.y, toOut.y) + outward
        : Math.min(fromOut.y, toOut.y) - outward
      : (fromOut.y + toOut.y) / 2
    points.push({ x: fromOut.x, y: midY }, { x: toOut.x, y: midY })
  } else if (horizontal(fromSide)) {
    const candidates = [[{ x: fromOut.x, y: toOut.y }], [{ x: toOut.x, y: fromOut.y }]]
    const safe = candidates.find(
      (candidate) => !pathPassesThrough([from, fromOut, ...candidate, toOut, to], boxTo),
    )
    points.push(...(safe ?? candidates[0]!))
  } else {
    const candidates = [[{ x: toOut.x, y: fromOut.y }], [{ x: fromOut.x, y: toOut.y }]]
    const safe = candidates.find(
      (candidate) => !pathPassesThrough([from, fromOut, ...candidate, toOut, to], boxTo),
    )
    points.push(...(safe ?? candidates[0]!))
  }

  points.push(toOut, to)
  return dedupePoints(points)
}
