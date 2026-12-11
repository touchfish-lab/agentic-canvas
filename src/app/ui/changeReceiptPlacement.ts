/**
 * 原地改动回执（issue #193）的类型定义与视口定位计算。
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

export interface ChangeReceiptData {
  readonly episode: string
  /** 本轮所有成功工具调用去重后的 affectedIds */
  readonly affectedIds: readonly string[]
  readonly createdIds: readonly string[]
  readonly updatedIds: readonly string[]
  readonly deletedBoxes: readonly DeletedElementBox[]
  /** 改动元素的画布坐标并集包围盒 */
  readonly unionBox: CanvasBounds | null
  /** 描边发光是否处于亮起期（约 3s 后淡出） */
  readonly glowActive: boolean
}

export interface PlacementResult {
  readonly offscreen: boolean
  readonly arrow: string | null
  readonly style: CSSProperties
}

const CAPSULE_ESTIMATED_WIDTH = 280
const CAPSULE_ESTIMATED_HEIGHT = 40
const EDGE_PADDING = 16
const TOP_CLEARANCE = 72
const BOTTOM_CLEARANCE = 88

function directionArrow(dx: number, dy: number): string {
  const horiz = dx < 0 ? '←' : dx > 0 ? '→' : ''
  const vert = dy < 0 ? '↑' : dy > 0 ? '↓' : ''
  if (vert === '↑' && horiz === '←') return '↖'
  if (vert === '↑' && horiz === '→') return '↗'
  if (vert === '↓' && horiz === '←') return '↙'
  if (vert === '↓' && horiz === '→') return '↘'
  return vert || horiz || '•'
}

export function computeChangeReceiptPlacement(
  anchorRect: StageViewportBox | null | undefined,
  stageSize: { readonly width: number; readonly height: number } | null | undefined,
  drawerInset = 0,
): PlacementResult {
  if (!anchorRect || !stageSize || stageSize.width <= 0 || stageSize.height <= 0) {
    return {
      offscreen: false,
      arrow: null,
      style: {
        top: TOP_CLEARANCE,
        left: `calc((100% - ${drawerInset}px) / 2)`,
        transform: 'translateX(-50%)',
      },
    }
  }

  const minX = EDGE_PADDING
  const maxX = Math.max(
    minX + CAPSULE_ESTIMATED_WIDTH,
    stageSize.width - drawerInset - EDGE_PADDING,
  )
  const minY = TOP_CLEARANCE
  const maxY = Math.max(minY + CAPSULE_ESTIMATED_HEIGHT, stageSize.height - BOTTOM_CLEARANCE)

  const anchorRight = anchorRect.left + anchorRect.width
  const anchorBottom = anchorRect.top + anchorRect.height
  const anchorCenterX = anchorRect.left + anchorRect.width / 2
  const anchorCenterY = anchorRect.top + anchorRect.height / 2

  const overlapsHoriz = anchorRight >= minX && anchorRect.left <= maxX
  const overlapsVert = anchorBottom >= minY && anchorRect.top <= maxY

  if (overlapsHoriz && overlapsVert) {
    // 视口内：优先贴近并集框上方；上方空间不足则放在下方
    const clampedLeft = Math.min(
      Math.max(minX, anchorCenterX - CAPSULE_ESTIMATED_WIDTH / 2),
      maxX - CAPSULE_ESTIMATED_WIDTH,
    )
    const preferTop = anchorRect.top - CAPSULE_ESTIMATED_HEIGHT - 12
    const top =
      preferTop >= minY
        ? preferTop
        : Math.min(maxY - CAPSULE_ESTIMATED_HEIGHT, Math.max(minY, anchorBottom + 12))
    return {
      offscreen: false,
      arrow: null,
      style: {
        left: Math.round(clampedLeft),
        top: Math.round(top),
      },
    }
  }

  // 视口外：贴近对应视口边缘并计算指向目标的方向箭头
  const clampedCenterX = Math.min(
    Math.max(minX + CAPSULE_ESTIMATED_WIDTH / 2, anchorCenterX),
    maxX - CAPSULE_ESTIMATED_WIDTH / 2,
  )
  const clampedCenterY = Math.min(
    Math.max(minY + CAPSULE_ESTIMATED_HEIGHT / 2, anchorCenterY),
    maxY - CAPSULE_ESTIMATED_HEIGHT / 2,
  )
  const dx = anchorCenterX < minX ? -1 : anchorCenterX > maxX ? 1 : 0
  const dy = anchorCenterY < minY ? -1 : anchorCenterY > maxY ? 1 : 0

  return {
    offscreen: true,
    arrow: directionArrow(dx, dy),
    style: {
      left: Math.round(clampedCenterX - CAPSULE_ESTIMATED_WIDTH / 2),
      top: Math.round(clampedCenterY - CAPSULE_ESTIMATED_HEIGHT / 2),
    },
  }
}
