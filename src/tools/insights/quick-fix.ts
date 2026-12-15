/**
 * 画布体检本地快速修复（issue #293，成员 C · 组 4 主动发现画布问题并提出建议）。
 *
 * 复核空白图形清理范围，并为被体检标记的重叠元素就近寻找互不重叠的安全坐标。
 * - 纯函数、离线、毫秒级，不依赖大模型；
 * - 只移动被标记的元素，其余自由节点与场景框都视为不可移动的障碍；
 * - 搜索范围限定在「画板 ∪ 当前全部内容包围盒」内，不会把元素甩出画面；
 * - 任何一个元素找不到安全位置时整体放弃，返回失败原因且不产出任何位移（不做半成品修复）。
 */

import type { CanvasDocument, CanvasElement, Point } from '../../shared/element'

/** 打开确认区和提交前共用同一条件，跳过已删除、已填写或已归入场景的图形。 */
export function clearableEmptyShapeIds(document: CanvasDocument, ids: readonly string[]): string[] {
  return ids.filter((id) => {
    const item = document.elements[id]
    return item?.type === 'shape' && item.sceneId === undefined && item.text.trim() === ''
  })
}

export interface OverlapResolutionMove {
  readonly elementId: string
  readonly position: Point
}

export type OverlapResolution =
  | { readonly ok: true; readonly moves: readonly OverlapResolutionMove[] }
  | { readonly ok: false; readonly reason: string }

export interface ResolveOverlapsOptions {
  /** 画板尺寸，默认 1200 × 800 */
  readonly canvasWidth?: number
  readonly canvasHeight?: number
  /** 元素之间保留的最小间距，默认 16px */
  readonly gap?: number
}

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

const DEFAULT_GAP = 16

function boxOf(element: CanvasElement): Box {
  return {
    x: element.position.x,
    y: element.position.y,
    width: element.size.width,
    height: element.size.height,
  }
}

/** 两个盒子在保留 gap 间距的意义下是否冲突（贴边留足 gap 视为不冲突） */
function conflicts(a: Box, b: Box, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
  )
}

function isObstacle(element: CanvasElement): boolean {
  if (element.type === 'connector') return false
  // 场景框本身是整体障碍；场景内的受控子元素已被场景框覆盖，不再单独参与
  if (element.type === 'scene') return true
  return element.sceneId === undefined
}

/**
 * 为被标记的重叠元素计算互不重叠的就近位置。
 * 处理顺序按阅读序（上→下、左→右、再按 ID）固定，保证同一输入总得到同一结果。
 */
export function resolveOverlaps(
  document: CanvasDocument,
  flaggedIds: readonly string[],
  options: ResolveOverlapsOptions = {},
): OverlapResolution {
  const gap = options.gap ?? DEFAULT_GAP
  const canvasWidth = options.canvasWidth ?? 1200
  const canvasHeight = options.canvasHeight ?? 800
  const all = Object.values(document.elements)

  const flaggedSet = new Set(flaggedIds)
  const flagged = all
    .filter((element) => flaggedSet.has(element.id) && isObstacle(element))
    .filter((element) => element.type !== 'scene')
    .sort(
      (a, b) =>
        a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id),
    )
  if (flagged.length === 0) {
    return { ok: false, reason: '没有需要错开的重叠元素' }
  }

  const obstacles: Box[] = all
    .filter(
      (element) => isObstacle(element) && (element.type === 'scene' || !flaggedSet.has(element.id)),
    )
    .map(boxOf)

  // 可用范围：画板与现有内容包围盒的并集，既不丢掉画板外的既有内容，也不把元素甩到远处
  const contentBoxes = all.filter(isObstacle).map(boxOf)
  const bounds = {
    left: Math.min(0, ...contentBoxes.map((box) => box.x)),
    top: Math.min(0, ...contentBoxes.map((box) => box.y)),
    right: Math.max(canvasWidth, ...contentBoxes.map((box) => box.x + box.width)),
    bottom: Math.max(canvasHeight, ...contentBoxes.map((box) => box.y + box.height)),
  }

  const fits = (box: Box): boolean =>
    box.x >= bounds.left &&
    box.y >= bounds.top &&
    box.x + box.width <= bounds.right &&
    box.y + box.height <= bounds.bottom &&
    obstacles.every((other) => !conflicts(box, other, gap))

  const moves: OverlapResolutionMove[] = []
  for (const element of flagged) {
    const origin = boxOf(element)
    if (fits(origin)) {
      obstacles.push(origin)
      continue
    }
    const placed = findNearestSlot(origin, obstacles, gap, fits, bounds)
    if (placed === null) {
      return {
        ok: false,
        reason: '画布空间不足，无法在附近为重叠元素找到不遮挡的位置，可尝试「交给 AI 修复」',
      }
    }
    obstacles.push(placed)
    moves.push({
      elementId: element.id,
      position: { x: placed.x, y: placed.y },
    })
  }
  return { ok: true, moves }
}

/**
 * 就近寻位：先尝试「紧贴某个障碍物四边」的候选点（位移最小、视觉上最整齐），
 * 都不行再按障碍边界扫描整个可用区。候选点统一按位移距离排序，距离相同按坐标排序保证确定性。
 */
function findNearestSlot(
  origin: Box,
  obstacles: readonly Box[],
  gap: number,
  fits: (box: Box) => boolean,
  bounds: { left: number; top: number; right: number; bottom: number },
): Box | null {
  const candidates: Point[] = []
  for (const other of obstacles) {
    const right = other.x + other.width + gap
    const left = other.x - origin.width - gap
    const below = other.y + other.height + gap
    const above = other.y - origin.height - gap
    candidates.push(
      { x: right, y: origin.y },
      { x: left, y: origin.y },
      { x: origin.x, y: below },
      { x: origin.x, y: above },
      { x: right, y: other.y },
      { x: left, y: other.y },
      { x: other.x, y: below },
      { x: other.x, y: above },
    )
  }
  const byDistance = (a: Point, b: Point) =>
    Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y) ||
    a.y - b.y ||
    a.x - b.x
  candidates.sort(byDistance)
  for (const point of candidates) {
    const box = { ...origin, x: point.x, y: point.y }
    if (fits(box)) return box
  }

  // 任一可行位置都能向上、向左挪至接触障碍或边界。只需检查这些行，
  // 每行按 x 顺序跳过冲突区间，开销取决于障碍数量而非画布像素面积。
  const rows = new Set([bounds.top, ...obstacles.map((box) => box.y + box.height + gap)])
  const ordered = [...obstacles].sort((a, b) => a.x - b.x)
  let best: Box | null = null
  for (const y of rows) {
    if (y + origin.height > bounds.bottom) continue
    const slot = { ...origin, x: bounds.left, y }
    for (const other of ordered) {
      if (conflicts(slot, other, gap)) slot.x = other.x + other.width + gap
      if (slot.x + slot.width > bounds.right) break
    }
    if (fits(slot) && (best === null || byDistance(slot, best) < 0)) best = slot
  }
  return best
}
