import { isDetour, routedLabelPosition } from '../layout/spatial'
/**
 * 连线路径折线圆角化、弧长中点与运行时包围盒纯函数工具
 *
 * 独立于 React 组件导出, 保证 Vite Fast Refresh 零警告并供 ElementView / CanvasView / App 共用
 */

import type { AnchorPosition, ConnectorElement, Point } from '../../shared/element'
import type { BoundingBox } from '../../shared/geometry'

import { computeCubicBezierPoints, polylineMidpoint } from '../layout/connectorGeometry'
export { connectorLabelBox, polylineMidpoint } from '../layout/connectorGeometry'

/** 生成平滑三次贝塞尔连线的 SVG path d 字符串（用于思维导图等树状分支连线） */
export function cubicBezierConnectorPath(
  from: Point,
  to: Point,
  fromAnchor?: AnchorPosition,
  toAnchor?: AnchorPosition,
): string {
  const { start, c1, c2, end } = computeCubicBezierPoints(from, to, fromAnchor, toAnchor)
  return `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`
}

/** 计算三次贝塞尔连线在 t=0.5 处的精确中点坐标 */
export function cubicBezierMidpoint(
  from: Point,
  to: Point,
  fromAnchor?: AnchorPosition,
  toAnchor?: AnchorPosition,
): Point {
  const { start, c1, c2, end } = computeCubicBezierPoints(from, to, fromAnchor, toAnchor)
  return {
    x: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x,
    y: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y,
  }
}

export interface ResolvedConnectorGeometry {
  readonly isBezier: boolean
  readonly d: string
  readonly mid: Point
  readonly bbox: BoundingBox
}

/**
 * 统一解析连线的最终 SVG 路径、精确中点与包围盒（兼顾正交圆角折线与三次贝塞尔曲线），
 * 供主连线、点击热区、高亮环、聚焦环、选中框、语境光圈、归因角标与就地标签编辑器共用。
 */
export function resolveConnectorPath(
  element: Pick<ConnectorElement, 'fromAnchor' | 'toAnchor' | 'style'>,
  points: readonly Point[],
): ResolvedConnectorGeometry {
  const startPoint = points[0]
  const endPoint = points.at(-1)
  if (
    !isDetour(points) &&
    element.style.pathStyle === 'bezier' &&
    points.length >= 2 &&
    startPoint &&
    endPoint
  ) {
    const bezier = computeCubicBezierPoints(
      startPoint,
      endPoint,
      element.fromAnchor,
      element.toAnchor,
    )
    const d = `M ${bezier.start.x} ${bezier.start.y} C ${bezier.c1.x} ${bezier.c1.y} ${bezier.c2.x} ${bezier.c2.y} ${bezier.end.x} ${bezier.end.y}`
    const mid: Point = {
      x: 0.125 * bezier.start.x + 0.375 * bezier.c1.x + 0.375 * bezier.c2.x + 0.125 * bezier.end.x,
      y: 0.125 * bezier.start.y + 0.375 * bezier.c1.y + 0.375 * bezier.c2.y + 0.125 * bezier.end.y,
    }
    const bbox = connectorBoundingBoxFromPoints([bezier.start, bezier.c1, bezier.c2, bezier.end])
    return { isBezier: true, d, mid: routedLabelPosition(points) ?? mid, bbox }
  }
  return {
    isBezier: false,
    d: roundedPolylinePath(points),
    mid: routedLabelPosition(points) ?? polylineMidpoint(points),
    bbox: connectorBoundingBoxFromPoints(points),
  }
}

/** 将折线顶点序列转换为带圆角过渡的 SVG path d 字符串 */
export function roundedPolylinePath(points: readonly Point[]): string {
  const first = points[0]
  if (first === undefined) return ''
  if (points.length === 1) return `M ${first.x} ${first.y}`
  const round = (from: Point, to: Point, distance: number): Point => {
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    if (length === 0) return from
    const ratio = distance / length
    return { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio }
  }
  let path = `M ${first.x} ${first.y}`
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]
    const current = points[index]
    const next = points[index + 1]
    if (previous === undefined || current === undefined || next === undefined) continue
    const radius = Math.min(
      10,
      Math.hypot(current.x - previous.x, current.y - previous.y) / 2,
      Math.hypot(next.x - current.x, next.y - current.y) / 2,
    )
    if (radius < 0.5) {
      path += ` L ${current.x} ${current.y}`
      continue
    }
    const before = round(current, previous, radius)
    const after = round(current, next, radius)
    path += ` L ${before.x} ${before.y} Q ${current.x} ${current.y} ${after.x} ${after.y}`
  }
  const last = points.at(-1)
  if (last !== undefined) path += ` L ${last.x} ${last.y}`
  return path
}

/** 按已计算的折线点列求 connector 运行时包围盒 */
export function connectorBoundingBoxFromPoints(points: readonly Point[]) {
  if (points.length === 0) {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of points) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(maxX - minX, 1),
    height: Math.max(maxY - minY, 1),
  }
}
