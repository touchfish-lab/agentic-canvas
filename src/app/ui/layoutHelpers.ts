/**
 * 画布多选节点对齐、等距分布、尺寸统一与一键智能整理几何计算模块（issue #238）。
 * 检查器与选中态浮动工具条共用同一套几何计算，输出可直接提交给用户的原子批量更新补丁。
 */

import { layoutCards } from '../../canvas/layout/spatial'
import { keepGridInFrames } from '../../canvas/layout/partitionGrid'
import type { CanvasElement, Point } from '../../shared/element'

const WORLD_OVERFLOW_X = 2400
const WORLD_OVERFLOW_Y = 1600
export type MultiAlignMode =
  'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom' | 'dist-x' | 'dist-y'

export type SizeMatchMode = 'match-width' | 'match-height' | 'match-size'

export type TidyArrangeMode = 'tidy-row' | 'tidy-column' | 'tidy-grid'

export interface ElementPatchUpdate {
  readonly elementId: string
  readonly patch: Record<string, unknown>
}

export function layoutSelection(nodes: readonly CanvasElement[]) {
  // 少量纯文本是用户明确选中的比较对象，不能因其中一行较长就将它当作标题。
  if (nodes.length <= 3 && nodes.every((n) => n.type === 'text')) return nodes
  const cards = layoutCards(nodes)
  if (cards.length < 3) return cards
  const shapes = cards.filter((n) => n.type === 'shape')
  const peers = shapes.length >= 3 ? shapes : cards
  const widths = peers.map((n) => n.size.width).sort((a, b) => a - b)
  const median = widths[Math.floor((widths.length - 1) / 2)]!
  // 多行标题也可能超过 80px 高。只保护上下独占一行的宽幅矩形，保留并排宽列。
  return cards.filter((n) => {
    if (n.type !== 'shape' || n.shapeKind !== 'rectangle') return true
    if (n.size.width <= median * 2.2 || n.size.width < n.size.height * 3) return true
    const above = peers.every((p) => p === n || p.position.y >= n.position.y + n.size.height)
    const below = peers.every((p) => p === n || p.position.y + p.size.height <= n.position.y)
    return !above && !below
  })
}

export function computeMultiAlignUpdates(
  nodes: readonly CanvasElement[],
  mode: MultiAlignMode,
  canvasWidth = 1600,
  canvasHeight = 1000,
): ElementPatchUpdate[] {
  const movable = layoutSelection(nodes)
  if (movable.length < 2) return []

  const minX = Math.min(...movable.map((el) => el.position.x))
  const maxX = Math.max(...movable.map((el) => el.position.x + el.size.width))
  const midX = (minX + maxX) / 2
  const minY = Math.min(...movable.map((el) => el.position.y))
  const maxY = Math.max(...movable.map((el) => el.position.y + el.size.height))
  const midY = (minY + maxY) / 2

  const clampX = (x: number, width: number) =>
    Math.round(Math.min(Math.max(-WORLD_OVERFLOW_X, x), canvasWidth + WORLD_OVERFLOW_X - width))
  const clampY = (y: number, height: number) =>
    Math.round(Math.min(Math.max(-WORLD_OVERFLOW_Y, y), canvasHeight + WORLD_OVERFLOW_Y - height))

  if (mode === 'dist-x' && movable.length >= 3) {
    const sorted = [...movable].sort((a, b) => a.position.x - b.position.x)
    const totalWidths = sorted.reduce((sum, el) => sum + el.size.width, 0)
    const span = maxX - minX
    const gap = Math.max(12, (span - totalWidths) / (sorted.length - 1))
    let cursor = sorted[0]!.position.x
    const updates: ElementPatchUpdate[] = []
    for (const el of sorted) {
      const nextX = clampX(cursor, el.size.width)
      if (nextX !== el.position.x) {
        updates.push({ elementId: el.id, patch: { position: { x: nextX, y: el.position.y } } })
      }
      cursor += el.size.width + gap
    }
    return updates
  }

  if (mode === 'dist-y' && movable.length >= 3) {
    const sorted = [...movable].sort((a, b) => a.position.y - b.position.y)
    const totalHeights = sorted.reduce((sum, el) => sum + el.size.height, 0)
    const span = maxY - minY
    const gap = Math.max(12, (span - totalHeights) / (sorted.length - 1))
    let cursor = sorted[0]!.position.y
    const updates: ElementPatchUpdate[] = []
    for (const el of sorted) {
      const nextY = clampY(cursor, el.size.height)
      if (nextY !== el.position.y) {
        updates.push({ elementId: el.id, patch: { position: { x: el.position.x, y: nextY } } })
      }
      cursor += el.size.height + gap
    }
    return updates
  }

  const updates: ElementPatchUpdate[] = []
  for (const el of movable) {
    let nextX = el.position.x
    let nextY = el.position.y
    if (mode === 'left') nextX = minX
    else if (mode === 'center-x') nextX = midX - el.size.width / 2
    else if (mode === 'right') nextX = maxX - el.size.width
    else if (mode === 'top') nextY = minY
    else if (mode === 'center-y') nextY = midY - el.size.height / 2
    else if (mode === 'bottom') nextY = maxY - el.size.height

    nextX = clampX(nextX, el.size.width)
    nextY = clampY(nextY, el.size.height)
    if (nextX !== el.position.x || nextY !== el.position.y) {
      updates.push({ elementId: el.id, patch: { position: { x: nextX, y: nextY } } })
    }
  }
  return updates
}

/**
 * 将多选节点统一为等宽、等高或等尺寸（取当前选区内最大宽/高，避免较长文案被裁切）。
 */
export function computeSizeMatchUpdates(
  nodes: readonly CanvasElement[],
  mode: SizeMatchMode,
): ElementPatchUpdate[] {
  const resizable = layoutSelection(nodes)
  if (resizable.length < 2) return []

  const targetWidth = Math.round(Math.max(...resizable.map((el) => el.size.width)))
  const targetHeight = Math.round(Math.max(...resizable.map((el) => el.size.height)))

  const updates: ElementPatchUpdate[] = []
  for (const el of resizable) {
    const nextWidth = mode === 'match-height' ? el.size.width : targetWidth
    const nextHeight = mode === 'match-width' ? el.size.height : targetHeight
    if (nextWidth !== el.size.width || nextHeight !== el.size.height) {
      updates.push({
        elementId: el.id,
        patch: {
          size: { width: nextWidth, height: nextHeight },
        },
      })
    }
  }
  return updates
}

/**
 * 一键智能整齐排布：
 * - tidy-row：按当前阅读序横向等距（36px）排列并沿水平中线对齐
 * - tidy-column：按当前阅读序纵向等距（28px）排列并沿垂直中线对齐
 * - tidy-grid：按均衡列数（ceil(sqrt(N))）整理为紧凑对齐网格
 */
export function computeTidyArrangeUpdates(
  nodes: readonly CanvasElement[],
  mode: TidyArrangeMode,
  options?: {
    readonly gapX?: number
    readonly gapY?: number
    readonly columns?: number
    readonly visibleElements?: readonly CanvasElement[]
  },
): ElementPatchUpdate[] {
  const movable = layoutSelection(nodes)
  if (movable.length < 2) return []

  const gapX = options?.gapX ?? 36
  const gapY = options?.gapY ?? 32
  const minX = Math.round(Math.min(...movable.map((el) => el.position.x)))
  const minY = Math.round(Math.min(...movable.map((el) => el.position.y)))

  if (mode === 'tidy-row') {
    const sorted = [...movable].sort((a, b) =>
      Math.abs(a.position.x - b.position.x) > 12
        ? a.position.x - b.position.x
        : a.position.y - b.position.y,
    )
    const avgCenterY =
      sorted.reduce((sum, el) => sum + el.position.y + el.size.height / 2, 0) / sorted.length
    let cursorX = minX
    const updates: ElementPatchUpdate[] = []
    for (const el of sorted) {
      const nextX = Math.round(cursorX)
      const nextY = Math.max(16, Math.round(avgCenterY - el.size.height / 2))
      if (nextX !== el.position.x || nextY !== el.position.y) {
        updates.push({
          elementId: el.id,
          patch: { position: { x: nextX, y: nextY } },
        })
      }
      cursorX += el.size.width + gapX
    }
    return updates
  }

  if (mode === 'tidy-column') {
    const sorted = [...movable].sort((a, b) =>
      Math.abs(a.position.y - b.position.y) > 12
        ? a.position.y - b.position.y
        : a.position.x - b.position.x,
    )
    const avgCenterX =
      sorted.reduce((sum, el) => sum + el.position.x + el.size.width / 2, 0) / sorted.length
    let cursorY = minY
    const updates: ElementPatchUpdate[] = []
    for (const el of sorted) {
      const nextX = Math.max(16, Math.round(avgCenterX - el.size.width / 2))
      const nextY = Math.round(cursorY)
      if (nextX !== el.position.x || nextY !== el.position.y) {
        updates.push({
          elementId: el.id,
          patch: { position: { x: nextX, y: nextY } },
        })
      }
      cursorY += el.size.height + gapY
    }
    return updates
  }

  // tidy-grid：按阅读顺序（先行后列）排序并排成整齐网格
  const sorted = [...movable].sort((a, b) => {
    if (Math.abs(a.position.y - b.position.y) > 48) return a.position.y - b.position.y
    return a.position.x - b.position.x
  })
  const cols = Math.max(2, options?.columns ?? Math.ceil(Math.sqrt(sorted.length)))
  const rows = Math.ceil(sorted.length / cols)

  const colWidths = Array.from({ length: cols }, (_, col) => {
    let maxW = 0
    for (let row = 0; row < rows; row += 1) {
      const item = sorted[row * cols + col]
      if (item !== undefined) maxW = Math.max(maxW, item.size.width)
    }
    return maxW
  })

  const rowHeights = Array.from({ length: rows }, (_, row) => {
    let maxH = 0
    for (let col = 0; col < cols; col += 1) {
      const item = sorted[row * cols + col]
      if (item !== undefined) maxH = Math.max(maxH, item.size.height)
    }
    return maxH
  })

  const colOffsets: number[] = []
  let accX = minX
  for (let c = 0; c < cols; c += 1) {
    colOffsets.push(accX)
    accX += (colWidths[c] ?? 0) + gapX
  }

  const rowOffsets: number[] = []
  let accY = minY
  for (let r = 0; r < rows; r += 1) {
    rowOffsets.push(accY)
    accY += (rowHeights[r] ?? 0) + gapY
  }

  const positions = new Map<string, Point>()
  sorted.forEach((el, index) => {
    const row = Math.floor(index / cols)
    const col = index % cols
    const cellX = colOffsets[col] ?? minX
    const cellY = rowOffsets[row] ?? minY
    const cellW = colWidths[col] ?? el.size.width
    const cellH = rowHeights[row] ?? el.size.height
    const nextX = Math.round(cellX + (cellW - el.size.width) / 2)
    const nextY = Math.round(cellY + (cellH - el.size.height) / 2)
    positions.set(el.id, { x: nextX, y: nextY })
  })
  if (options?.columns === undefined)
    keepGridInFrames(options?.visibleElements ?? nodes, movable, positions, gapX, gapY)
  const updates: ElementPatchUpdate[] = []
  for (const n of sorted) {
    const position = positions.get(n.id)!
    if (position.x !== n.position.x || position.y !== n.position.y)
      updates.push({ elementId: n.id, patch: { position } })
  }
  return updates
}
