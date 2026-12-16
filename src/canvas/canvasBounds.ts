/**
 * 自适应无限扩张画布世界边界计算（Issue #310）。
 *
 * - 空画布或全部元素位于默认画幅 [40..1160] × [40..760] 内时，精确返回 { x: 0, y: 0, width: 1200, height: 800 }；
 * - 任意元素逼近或超出默认边界（包括向右、向下或负坐标）时，向对应方向按 80px 步进平滑扩张并留足 160px 呼吸边距，
 *   确保 SVG 视口与底纹完整覆盖，永不裁切。
 */

import type { CanvasElement } from '../shared/element'
import type { BoundingBox } from '../shared/geometry'
import { routeEdge } from './layout/spatial'
import { connectorLabelBox, resolveConnectorPath } from './renderer/connectorPath'

export const DEFAULT_CANVAS_WIDTH = 1200
export const DEFAULT_CANVAS_HEIGHT = 800

const EXPAND_PADDING = 160
const EXPAND_STEP = 80

function snapDown(value: number): number {
  return Math.floor(value / EXPAND_STEP) * EXPAND_STEP
}

function snapUp(value: number): number {
  return Math.ceil(value / EXPAND_STEP) * EXPAND_STEP
}

/** 连线的存储位置可能只是占位。按实际绘制路径和标签计入内容范围。 */
export function collectContentBox(elements: readonly CanvasElement[]): BoundingBox | null {
  const map = Object.fromEntries(elements.map((el) => [el.id, el]))
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  function include({ x, y, width, height }: BoundingBox) {
    const right = x + width
    const bottom = y + height
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(right) ||
      !Number.isFinite(bottom) ||
      width < 0 ||
      height < 0
    )
      return
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, right)
    maxY = Math.max(maxY, bottom)
  }
  for (const el of elements) {
    if (el.type === 'scene') continue
    if (el.type === 'connector' && map[el.fromId] && map[el.toId]) {
      const { bbox, mid } = resolveConnectorPath(el, routeEdge(el, map))
      include(bbox)
      if (el.text) include(connectorLabelBox(mid, el.text))
    } else include({ ...el.position, ...el.size })
  }
  if (!Number.isFinite(minX)) return null
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function computeCanvasSurfaceBounds(elements: readonly CanvasElement[]): BoundingBox {
  return canvasSurfaceFromBox(collectContentBox(elements))
}

/** 复用已计算的内容范围，避免适配与扩张重复执行连线绕行搜索。 */
export function canvasSurfaceFromBox(content: BoundingBox | null): BoundingBox {
  if (!content) return { x: 0, y: 0, width: DEFAULT_CANVAS_WIDTH, height: DEFAULT_CANVAS_HEIGHT }
  const minX = content.x
  const minY = content.y
  const maxX = content.x + content.width
  const maxY = content.y + content.height

  const left = minX < 0 ? snapDown(minX - EXPAND_PADDING) : 0
  const top = minY < 0 ? snapDown(minY - EXPAND_PADDING) : 0
  const right = maxX > DEFAULT_CANVAS_WIDTH ? snapUp(maxX + EXPAND_PADDING) : DEFAULT_CANVAS_WIDTH
  const bottom =
    maxY > DEFAULT_CANVAS_HEIGHT ? snapUp(maxY + EXPAND_PADDING) : DEFAULT_CANVAS_HEIGHT

  return {
    x: left,
    y: top,
    width: Math.max(DEFAULT_CANVAS_WIDTH, right - left),
    height: Math.max(DEFAULT_CANVAS_HEIGHT, bottom - top),
  }
}
