/**
 * 自适应无限扩张画布世界边界计算（Issue #310）。
 *
 * - 空画布或全部元素位于默认画幅 [40..1160] × [40..760] 内时，精确返回 { x: 0, y: 0, width: 1200, height: 800 }；
 * - 任意元素逼近或超出默认边界（包括向右、向下或负坐标）时，向对应方向按 80px 步进平滑扩张并留足 160px 呼吸边距，
 *   确保 SVG 视口与底纹完整覆盖，永不裁切。
 */

import type { CanvasElement } from '../shared/element'
import type { BoundingBox } from '../shared/geometry'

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

/** 按全部可见元素（不含 scene 元数据句柄）计算画布表面包围盒 */
export function computeCanvasSurfaceBounds(elements: readonly CanvasElement[]): BoundingBox {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const el of elements) {
    if (el.type === 'scene') continue
    const x1 = el.position.x
    const y1 = el.position.y
    const x2 = x1 + Math.max(0, el.size.width)
    const y2 = y1 + Math.max(0, el.size.height)
    if (
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      continue
    }
    if (x1 < minX) minX = x1
    if (y1 < minY) minY = y1
    if (x2 > maxX) maxX = x2
    if (y2 > maxY) maxY = y2
  }

  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: DEFAULT_CANVAS_WIDTH, height: DEFAULT_CANVAS_HEIGHT }
  }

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
