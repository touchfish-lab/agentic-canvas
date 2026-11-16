/**
 * 连线路径折线圆角化、弧长中点与运行时包围盒纯函数工具
 *
 * 独立于 React 组件导出, 保证 Vite Fast Refresh 零警告并供 ElementView / CanvasView / App 共用
 */

import type { Point } from '../../shared/element'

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

/** 计算折线路径按弧长折半的中点坐标 */
export function polylineMidpoint(points: readonly Point[]): Point {
  const segments: { from: Point; to: Point; length: number }[] = []
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    if (from === undefined || to === undefined) continue
    segments.push({ from, to, length: Math.hypot(to.x - from.x, to.y - from.y) })
  }
  const total = segments.reduce((sum, segment) => sum + segment.length, 0)
  if (total === 0) return points[0] ?? { x: 0, y: 0 }
  let remaining = total / 2
  for (const segment of segments) {
    if (remaining <= segment.length) {
      const ratio = segment.length === 0 ? 0 : remaining / segment.length
      return {
        x: segment.from.x + (segment.to.x - segment.from.x) * ratio,
        y: segment.from.y + (segment.to.y - segment.from.y) * ratio,
      }
    }
    remaining -= segment.length
  }
  return points.at(-1) ?? { x: 0, y: 0 }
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
