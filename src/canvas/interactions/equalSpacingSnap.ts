/**
 * 拖拽移动时的等距磁吸与双端像素间距标尺计算（issue #238）：
 *
 * 支持横轴（同水平带）与纵轴（同垂直带）三类等距关系：
 * 1. 右侧/下侧顺延：A — B — [Moving]，使 gap(B, Moving) === gap(A, B)
 * 2. 左侧/上侧顺延：[Moving] — A — B，使 gap(Moving, A) === gap(A, B)
 * 3. 中间等距插入：A — [Moving] — B，使 gap(A, Moving) === gap(Moving, B)
 */

import type { CanvasElement } from '../../shared/element'

export interface MovingBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface SpacingGuideSegment {
  readonly axis: 'x' | 'y'
  readonly start: number
  readonly end: number
  readonly cross: number
  readonly gap: number
}

export interface EqualSpacingSnapResult {
  readonly dx: number | null
  readonly dy: number | null
  readonly guides: readonly SpacingGuideSegment[]
}

const BAND_TOLERANCE_PX = 120
const MIN_GAP_PX = 8

function crossMidpoint(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  cStart: number,
  cEnd: number,
): number {
  const overlapStart = Math.max(aStart, bStart, cStart)
  const overlapEnd = Math.min(aEnd, bEnd, cEnd)
  if (overlapEnd >= overlapStart) {
    return Math.round((overlapStart + overlapEnd) / 2)
  }
  const avgCenter = ((aStart + aEnd) / 2 + (bStart + bEnd) / 2 + (cStart + cEnd) / 2) / 3
  return Math.round(avgCenter)
}

export function computeEqualSpacingSnap(
  movingBox: MovingBox,
  staticNodes: readonly CanvasElement[],
  thresholdPx = 5,
): EqualSpacingSnapResult {
  const eligible = staticNodes.filter((el) => el.type !== 'connector' && el.type !== 'scene')
  if (eligible.length < 2) {
    return { dx: null, dy: null, guides: [] }
  }

  let bestDx: number | null = null
  let bestGuidesX: SpacingGuideSegment[] = []

  // 横轴等距：筛选与 movingBox 处于同一水平带的静止节点
  const rowPeers = eligible
    .filter((peer) => {
      const vertGap =
        Math.max(peer.position.y, movingBox.y) -
        Math.min(peer.position.y + peer.size.height, movingBox.y + movingBox.height)
      return vertGap <= BAND_TOLERANCE_PX
    })
    .sort((a, b) => a.position.x - b.position.x)

  for (let i = 0; i < rowPeers.length - 1; i += 1) {
    const a = rowPeers[i]!
    const b = rowPeers[i + 1]!
    const aRight = a.position.x + a.size.width
    const bLeft = b.position.x
    const bRight = b.position.x + b.size.width
    const gapAB = bLeft - aRight
    if (gapAB < MIN_GAP_PX) continue

    const crossY = crossMidpoint(
      a.position.y,
      a.position.y + a.size.height,
      b.position.y,
      b.position.y + b.size.height,
      movingBox.y,
      movingBox.y + movingBox.height,
    )

    // 1) 右侧顺延：A — B — [Moving]
    const rightTargetX = bRight + gapAB
    const rightDiff = rightTargetX - movingBox.x
    if (
      Math.abs(rightDiff) <= thresholdPx &&
      (bestDx === null || Math.abs(rightDiff) < Math.abs(bestDx))
    ) {
      bestDx = rightDiff
      const roundedGap = Math.round(gapAB)
      bestGuidesX = [
        { axis: 'x', start: aRight, end: bLeft, cross: crossY, gap: roundedGap },
        { axis: 'x', start: bRight, end: rightTargetX, cross: crossY, gap: roundedGap },
      ]
    }

    // 2) 左侧顺延：[Moving] — A — B
    const leftTargetX = a.position.x - gapAB - movingBox.width
    const leftDiff = leftTargetX - movingBox.x
    if (
      Math.abs(leftDiff) <= thresholdPx &&
      (bestDx === null || Math.abs(leftDiff) < Math.abs(bestDx))
    ) {
      bestDx = leftDiff
      const roundedGap = Math.round(gapAB)
      bestGuidesX = [
        {
          axis: 'x',
          start: leftTargetX + movingBox.width,
          end: a.position.x,
          cross: crossY,
          gap: roundedGap,
        },
        { axis: 'x', start: aRight, end: bLeft, cross: crossY, gap: roundedGap },
      ]
    }

    // 3) 中间等距插入：A — [Moving] — B
    if (gapAB >= movingBox.width + MIN_GAP_PX * 2) {
      const midGap = (gapAB - movingBox.width) / 2
      const midTargetX = aRight + midGap
      const midDiff = midTargetX - movingBox.x
      if (
        Math.abs(midDiff) <= thresholdPx &&
        (bestDx === null || Math.abs(midDiff) < Math.abs(bestDx))
      ) {
        bestDx = midDiff
        const roundedGap = Math.round(midGap)
        bestGuidesX = [
          { axis: 'x', start: aRight, end: midTargetX, cross: crossY, gap: roundedGap },
          {
            axis: 'x',
            start: midTargetX + movingBox.width,
            end: bLeft,
            cross: crossY,
            gap: roundedGap,
          },
        ]
      }
    }
  }

  let bestDy: number | null = null
  let bestGuidesY: SpacingGuideSegment[] = []

  // 纵轴等距：筛选与 movingBox 处于同一垂直带的静止节点
  const colPeers = eligible
    .filter((peer) => {
      const horizGap =
        Math.max(peer.position.x, movingBox.x) -
        Math.min(peer.position.x + peer.size.width, movingBox.x + movingBox.width)
      return horizGap <= BAND_TOLERANCE_PX
    })
    .sort((a, b) => a.position.y - b.position.y)

  for (let i = 0; i < colPeers.length - 1; i += 1) {
    const a = colPeers[i]!
    const b = colPeers[i + 1]!
    const aBottom = a.position.y + a.size.height
    const bTop = b.position.y
    const bBottom = b.position.y + b.size.height
    const gapAB = bTop - aBottom
    if (gapAB < MIN_GAP_PX) continue

    const crossX = crossMidpoint(
      a.position.x,
      a.position.x + a.size.width,
      b.position.x,
      b.position.x + b.size.width,
      movingBox.x,
      movingBox.x + movingBox.width,
    )

    // 1) 下侧顺延：A / B / [Moving]
    const bottomTargetY = bBottom + gapAB
    const bottomDiff = bottomTargetY - movingBox.y
    if (
      Math.abs(bottomDiff) <= thresholdPx &&
      (bestDy === null || Math.abs(bottomDiff) < Math.abs(bestDy))
    ) {
      bestDy = bottomDiff
      const roundedGap = Math.round(gapAB)
      bestGuidesY = [
        { axis: 'y', start: aBottom, end: bTop, cross: crossX, gap: roundedGap },
        { axis: 'y', start: bBottom, end: bottomTargetY, cross: crossX, gap: roundedGap },
      ]
    }

    // 2) 上侧顺延：[Moving] / A / B
    const topTargetY = a.position.y - gapAB - movingBox.height
    const topDiff = topTargetY - movingBox.y
    if (
      Math.abs(topDiff) <= thresholdPx &&
      (bestDy === null || Math.abs(topDiff) < Math.abs(bestDy))
    ) {
      bestDy = topDiff
      const roundedGap = Math.round(gapAB)
      bestGuidesY = [
        {
          axis: 'y',
          start: topTargetY + movingBox.height,
          end: a.position.y,
          cross: crossX,
          gap: roundedGap,
        },
        { axis: 'y', start: aBottom, end: bTop, cross: crossX, gap: roundedGap },
      ]
    }

    // 3) 中间等距插入：A / [Moving] / B
    if (gapAB >= movingBox.height + MIN_GAP_PX * 2) {
      const midGap = (gapAB - movingBox.height) / 2
      const midTargetY = aBottom + midGap
      const midDiff = midTargetY - movingBox.y
      if (
        Math.abs(midDiff) <= thresholdPx &&
        (bestDy === null || Math.abs(midDiff) < Math.abs(bestDy))
      ) {
        bestDy = midDiff
        const roundedGap = Math.round(midGap)
        bestGuidesY = [
          { axis: 'y', start: aBottom, end: midTargetY, cross: crossX, gap: roundedGap },
          {
            axis: 'y',
            start: midTargetY + movingBox.height,
            end: bTop,
            cross: crossX,
            gap: roundedGap,
          },
        ]
      }
    }
  }

  return {
    dx: bestDx,
    dy: bestDy,
    guides: [...bestGuidesX, ...bestGuidesY],
  }
}
