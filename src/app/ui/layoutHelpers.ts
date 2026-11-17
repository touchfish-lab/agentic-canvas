/**
 * 画布多选节点排布与等距分布计算辅助模块。
 * 检查器与选中态浮动工具条共用同一套几何计算，输出可直接提交给用户的批量更新补丁。
 */

import type { CanvasElement } from '../../shared/element'

export type MultiAlignMode =
  'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom' | 'dist-x' | 'dist-y'

export interface ElementPatchUpdate {
  readonly elementId: string
  readonly patch: Record<string, unknown>
}

export function computeMultiAlignUpdates(
  nodes: readonly CanvasElement[],
  mode: MultiAlignMode,
  canvasWidth = 1200,
  canvasHeight = 800,
): ElementPatchUpdate[] {
  const movable = nodes.filter((el) => el.type !== 'connector' && el.type !== 'scene')
  if (movable.length < 2) return []

  const minX = Math.min(...movable.map((el) => el.position.x))
  const maxX = Math.max(...movable.map((el) => el.position.x + el.size.width))
  const midX = (minX + maxX) / 2
  const minY = Math.min(...movable.map((el) => el.position.y))
  const maxY = Math.max(...movable.map((el) => el.position.y + el.size.height))
  const midY = (minY + maxY) / 2

  const clampX = (x: number, width: number) =>
    Math.round(Math.min(Math.max(0, x), Math.max(0, canvasWidth - width)))
  const clampY = (y: number, height: number) =>
    Math.round(Math.min(Math.max(0, y), Math.max(0, canvasHeight - height)))

  if (mode === 'dist-x' && movable.length >= 3) {
    const sorted = [...movable].sort((a, b) => a.position.x - b.position.x)
    const totalWidths = sorted.reduce((sum, el) => sum + el.size.width, 0)
    const span = maxX - minX
    const gap = (span - totalWidths) / (sorted.length - 1)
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
    const gap = (span - totalHeights) / (sorted.length - 1)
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
