/**
 * 原地改动回执（issue #193 / #235 / #238）的类型定义、定位避让计算与审阅分组辅助。
 *
 * 拆出纯函数与类型，保持 ChangeReceipt.tsx 仅导出组件以符合 React Fast Refresh 约束。
 */

import type { CSSProperties } from 'react'

export interface DeletedElementBox {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface CanvasBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface StageViewportBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export type ChangeReceiptItemKind = 'created' | 'updated' | 'deleted'

export interface ChangeReceiptReviewItem {
  readonly id: string
  /** 人类可读名称（由 describeElements 生成，绝不暴露原始元素 ID） */
  readonly label: string
  readonly kind: ChangeReceiptItemKind
  /** 已删除非连线元素的原位画布包围盒，用于原位描边预览与视口平移 */
  readonly deletedBox?: DeletedElementBox
}

export interface ChangeReceiptData {
  readonly episode: string
  /** 本轮所有成功工具调用去重后的 affectedIds */
  readonly affectedIds: readonly string[]
  readonly createdIds: readonly string[]
  readonly updatedIds: readonly string[]
  readonly deletedBoxes: readonly DeletedElementBox[]
  /** 按新增 / 修改 / 删除归类的人类可读审阅条目 */
  readonly reviewItems?: readonly ChangeReceiptReviewItem[]
  /** 改动元素的画布坐标并集包围盒 */
  readonly unionBox: CanvasBounds | null
  /** 描边发光是否处于亮起期（约 3s 后淡出） */
  readonly glowActive: boolean
}

export interface PlacementOptions {
  readonly topClearance?: number
  /** 底部停靠指令栏与安全间距的总避让高度（默认 192px，确保不被底部输入框遮挡） */
  readonly bottomClearance?: number
  /** 胶囊预估宽度（默认 336px） */
  readonly estimatedWidth?: number
  /** 胶囊预估高度（默认 42px） */
  readonly estimatedHeight?: number
  /** 舞台左侧障碍区（如竖排浮动工具岛），当纵向重叠时将胶囊向右避让 */
  readonly leftObstacle?: StageViewportBox
  readonly minimap?: StageViewportBox
}

export interface PlacementResult {
  readonly offscreen: boolean
  readonly arrow: string | null
  readonly style: CSSProperties
  /** 展开审阅面板时是否向上弹出（位于舞台下半区或贴近底栏时向上展开以防遮挡） */
  readonly dropUp: boolean
  /** 展开审阅面板时是否靠右对齐（贴近舞台右边缘或抽屉内侧时防裁切） */
  readonly alignEnd: boolean
}

const DEFAULT_CAPSULE_WIDTH = 336
const DEFAULT_CAPSULE_HEIGHT = 42
const EDGE_PADDING = 16
const TOP_CLEARANCE = 72
export const DEFAULT_BOTTOM_CLEARANCE = 192

function directionArrow(dx: number, dy: number): string {
  const horiz = dx < 0 ? '←' : dx > 0 ? '→' : ''
  const vert = dy < 0 ? '↑' : dy > 0 ? '↓' : ''
  if (vert === '↑' && horiz === '←') return '↖'
  if (vert === '↑' && horiz === '→') return '↗'
  if (vert === '↓' && horiz === '←') return '↙'
  if (vert === '↓' && horiz === '→') return '↘'
  return vert || horiz || '•'
}

/**
 * 为未显式传入 reviewItems 的场景生成不含原始 ID 的安全可读回退条目。
 */
export function resolveChangeReceiptReviewItems(
  receipt: ChangeReceiptData,
): readonly ChangeReceiptReviewItem[] {
  if (receipt.reviewItems !== undefined && receipt.reviewItems.length > 0) {
    return receipt.reviewItems
  }

  const items: ChangeReceiptReviewItem[] = []
  const deletedBoxMap = new Map(receipt.deletedBoxes.map((box) => [box.id, box]))
  const knownIds = new Set<string>()

  receipt.createdIds.forEach((id, index) => {
    knownIds.add(id)
    items.push({
      id,
      label: `新增元素 ${index + 1}`,
      kind: 'created',
    })
  })

  receipt.updatedIds.forEach((id, index) => {
    knownIds.add(id)
    items.push({
      id,
      label: `修改元素 ${index + 1}`,
      kind: 'updated',
    })
  })

  let deletedIndex = 0
  for (const box of receipt.deletedBoxes) {
    knownIds.add(box.id)
    deletedIndex += 1
    items.push({
      id: box.id,
      label: `已删除元素 ${deletedIndex}`,
      kind: 'deleted',
      deletedBox: box,
    })
  }

  for (const id of receipt.affectedIds) {
    if (knownIds.has(id)) continue
    deletedIndex += 1
    const deletedBox = deletedBoxMap.get(id)
    items.push({
      id,
      label: `已删除元素 ${deletedIndex}`,
      kind: 'deleted',
      ...(deletedBox !== undefined ? { deletedBox } : {}),
    })
  }

  return items
}

export function computeChangeReceiptPlacement(
  anchorRect: StageViewportBox | null | undefined,
  stageSize: { readonly width: number; readonly height: number } | null | undefined,
  drawerInset = 0,
  options?: PlacementOptions,
): PlacementResult {
  const capsuleWidth = options?.estimatedWidth ?? DEFAULT_CAPSULE_WIDTH
  const capsuleHeight = options?.estimatedHeight ?? DEFAULT_CAPSULE_HEIGHT
  const bottomClearance = options?.bottomClearance ?? DEFAULT_BOTTOM_CLEARANCE

  if (!stageSize || stageSize.width <= 0 || stageSize.height <= 0) {
    return {
      offscreen: false,
      arrow: null,
      dropUp: true,
      alignEnd: false,
      style: {
        bottom: bottomClearance,
        left: `calc((100% - ${drawerInset}px) / 2)`,
        transform: 'translateX(-50%)',
      },
    }
  }

  const usableRight = stageSize.width - drawerInset - EDGE_PADDING
  const minY = options?.topClearance ?? TOP_CLEARANCE
  const maxY = Math.max(minY + capsuleHeight, stageSize.height - bottomClearance)
  let top = maxY - capsuleHeight
  let right = usableRight
  const toolbar = options?.leftObstacle
  const minX = toolbar ? Math.max(EDGE_PADDING, toolbar.left + toolbar.width + 10) : EDGE_PADDING
  const map = options?.minimap
  if (map && maxY > map.top - 8 && top < map.top + map.height + 8) {
    if (map.left - 8 - minX >= capsuleWidth) right = Math.min(right, map.left - 8)
    else top = Math.max(minY, map.top - 8 - capsuleHeight)
  }
  const left = Math.round(Math.max(minX, (minX + right - capsuleWidth) / 2))

  // 改动位置仅决定方向提示；胶囊与视口适配相互独立。
  const direction = (start: number, size: number, min: number, max: number) =>
    start + size < min ? -1 : start > max ? 1 : 0
  const dx = anchorRect ? direction(anchorRect.left, anchorRect.width, minX, usableRight) : 0
  const dy = anchorRect ? direction(anchorRect.top, anchorRect.height, minY, top) : 0
  const offscreen = dx !== 0 || dy !== 0
  return {
    offscreen,
    arrow: offscreen ? directionArrow(dx, dy) : null,
    dropUp: true,
    alignEnd: left + 316 > usableRight,
    style: { left, top: Math.floor(top), maxWidth: Math.max(0, usableRight - minX) },
  }
}
