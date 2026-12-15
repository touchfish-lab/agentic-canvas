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

  if (!anchorRect || !stageSize || stageSize.width <= 0 || stageSize.height <= 0) {
    return {
      offscreen: false,
      arrow: null,
      dropUp: false,
      alignEnd: false,
      style: {
        top: options?.topClearance ?? TOP_CLEARANCE,
        left: `calc((100% - ${drawerInset}px) / 2)`,
        transform: 'translateX(-50%)',
      },
    }
  }

  const usableRight = stageSize.width - drawerInset - EDGE_PADDING
  const minX = EDGE_PADDING
  const maxX = Math.max(minX + capsuleWidth, usableRight)
  const minY = options?.topClearance ?? TOP_CLEARANCE
  const maxY = Math.max(minY + capsuleHeight, stageSize.height - bottomClearance)

  const anchorRight = anchorRect.left + anchorRect.width
  const anchorBottom = anchorRect.top + anchorRect.height
  const anchorCenterX = anchorRect.left + anchorRect.width / 2
  const anchorCenterY = anchorRect.top + anchorRect.height / 2

  const overlapsHoriz = anchorRight >= minX && anchorRect.left <= maxX
  const overlapsVert = anchorBottom >= minY && anchorRect.top <= maxY

  const computePopoverDirections = (left: number, top: number) => {
    const spaceBelow = maxY - (top + capsuleHeight)
    const spaceAbove = top - minY
    const dropUp = spaceBelow < 250 && spaceAbove > spaceBelow
    const alignEnd = left + 316 > usableRight
    return { dropUp, alignEnd }
  }

  const avoidLeftObstacle = (left: number, top: number): number => {
    const obstacle = options?.leftObstacle
    if (!obstacle || obstacle.width <= 0 || obstacle.height <= 0) return left
    const overlapsVertically =
      top + capsuleHeight > obstacle.top - 8 && top < obstacle.top + obstacle.height + 8
    if (!overlapsVertically) return left
    const safeLeft = Math.ceil(obstacle.left + obstacle.width + 10)
    return Math.max(left, Math.min(Math.round(maxX - capsuleWidth), safeLeft))
  }

  if (overlapsHoriz && overlapsVert) {
    // 视口内：优先贴近并集框上方；上方空间不足则放在下方并严格避让底部停靠栏
    const clampedLeft = Math.min(
      Math.max(minX, anchorCenterX - capsuleWidth / 2),
      maxX - capsuleWidth,
    )
    const preferTop = anchorRect.top - capsuleHeight - 12
    const top =
      preferTop >= minY
        ? Math.min(preferTop, maxY - capsuleHeight)
        : Math.min(maxY - capsuleHeight, Math.max(minY, anchorBottom + 12))
    const roundedTop = Math.round(top)
    const roundedLeft = avoidLeftObstacle(Math.round(clampedLeft), roundedTop)
    const { dropUp, alignEnd } = computePopoverDirections(roundedLeft, roundedTop)
    return {
      offscreen: false,
      arrow: null,
      dropUp,
      alignEnd,
      style: {
        left: roundedLeft,
        top: roundedTop,
      },
    }
  }

  // 视口外：贴近对应安全可视边缘并计算指向目标的方向箭头
  const clampedCenterX = Math.min(
    Math.max(minX + capsuleWidth / 2, anchorCenterX),
    maxX - capsuleWidth / 2,
  )
  const clampedCenterY = Math.min(
    Math.max(minY + capsuleHeight / 2, anchorCenterY),
    maxY - capsuleHeight / 2,
  )
  const dx = anchorCenterX < minX ? -1 : anchorCenterX > maxX ? 1 : 0
  const dy = anchorCenterY < minY ? -1 : anchorCenterY > maxY ? 1 : 0
  const roundedTop = Math.round(clampedCenterY - capsuleHeight / 2)
  const roundedLeft = avoidLeftObstacle(Math.round(clampedCenterX - capsuleWidth / 2), roundedTop)
  const { dropUp, alignEnd } = computePopoverDirections(roundedLeft, roundedTop)

  return {
    offscreen: true,
    arrow: directionArrow(dx, dy),
    dropUp,
    alignEnd,
    style: {
      left: roundedLeft,
      top: roundedTop,
    },
  }
}
