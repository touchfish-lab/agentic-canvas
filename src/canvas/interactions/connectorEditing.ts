/**
 * 连线创作与精修几何辅助（issue #238）：
 *
 * - 目标节点四向锚点磁吸判定（<= 24px 精准锁边，中心区域回退自动推算）
 * - 点到连线折线段的几何距离计算（用于细连线双击标签编辑容错命中）
 * - 连线端点重连与方向反转的原子更新补丁构造
 */

import type { AnchorPosition, CanvasElement, ConnectorElement, Point } from '../../shared/element'
import { computeConnectorEndpoints, resolveConnectorSide } from '../../shared/geometry'
import { routeEdge } from '../layout/spatial'
import { connectorLabelBox, resolveConnectorPath } from '../renderer/connectorPath'

export const CONNECT_SIDES = ['top', 'right', 'bottom', 'left'] as const
export type ConnectSide = (typeof CONNECT_SIDES)[number]

export interface ConnectTargetMatch {
  readonly target: CanvasElement
  readonly anchor: ConnectSide
  /** 是否命中了四边 24px 磁吸锚点圈（用于渲染精确吸附外环） */
  readonly snappedPort: boolean
}

export interface ConnectorReconnectPayload {
  readonly connectorId: string
  readonly endpoint: 'from' | 'to'
  readonly targetId: string
  readonly targetAnchor: ConnectSide
}

export function getNodeSidePoint(element: CanvasElement, side: ConnectSide): Point {
  const { x, y } = element.position
  const { width, height } = element.size
  switch (side) {
    case 'top':
      return { x: x + width / 2, y }
    case 'right':
      return { x: x + width, y: y + height / 2 }
    case 'bottom':
      return { x: x + width / 2, y: y + height }
    case 'left':
      return { x, y: y + height / 2 }
  }
}

export function oppositeConnectSide(side: ConnectSide): ConnectSide {
  switch (side) {
    case 'top':
      return 'bottom'
    case 'right':
      return 'left'
    case 'bottom':
      return 'top'
    case 'left':
      return 'right'
  }
}

/**
 * 寻找连线/重连落点目标节点及目标锚点：
 * 1. 优先检查指针是否落在候选节点四边锚点 snapRadius（默认 24px）磁吸范围内；
 * 2. 若未贴近边缘锚点，则检查是否落在节点矩形内部并按源节点中心自动推断朝向。
 */
export function findConnectTargetWithSnap(
  orderedNodes: readonly CanvasElement[],
  point: Point,
  excludeNodeId: string,
  fallbackOrigin: Point | undefined,
  fallbackAnchor: ConnectSide,
  snapRadius = 24,
): ConnectTargetMatch | null {
  let bestPortMatch: {
    readonly target: CanvasElement
    readonly anchor: ConnectSide
    readonly dist: number
  } | null = null

  for (let i = orderedNodes.length - 1; i >= 0; i -= 1) {
    const candidate = orderedNodes[i]!
    if (
      candidate.id === excludeNodeId ||
      candidate.type === 'connector' ||
      candidate.type === 'scene'
    ) {
      continue
    }
    for (const side of CONNECT_SIDES) {
      const anchorPt = getNodeSidePoint(candidate, side)
      const dist = Math.hypot(point.x - anchorPt.x, point.y - anchorPt.y)
      if (dist <= snapRadius && (bestPortMatch === null || dist < bestPortMatch.dist)) {
        bestPortMatch = { target: candidate, anchor: side, dist }
      }
    }
  }

  if (bestPortMatch !== null) {
    return {
      target: bestPortMatch.target,
      anchor: bestPortMatch.anchor,
      snappedPort: true,
    }
  }

  for (let i = orderedNodes.length - 1; i >= 0; i -= 1) {
    const candidate = orderedNodes[i]!
    if (
      candidate.id === excludeNodeId ||
      candidate.type === 'connector' ||
      candidate.type === 'scene'
    ) {
      continue
    }
    if (
      point.x >= candidate.position.x &&
      point.x <= candidate.position.x + candidate.size.width &&
      point.y >= candidate.position.y &&
      point.y <= candidate.position.y + candidate.size.height
    ) {
      const resolved =
        fallbackOrigin !== undefined
          ? resolveConnectorSide(candidate, 'auto', fallbackOrigin)
          : fallbackAnchor
      return {
        target: candidate,
        anchor: resolved,
        snappedPort: false,
      }
    }
  }

  return null
}

export function distancePointToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 0.0001) {
    return Math.hypot(point.x - a.x, point.y - a.y)
  }
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq))
  const projX = a.x + t * dx
  const projY = a.y + t * dy
  return Math.hypot(point.x - projX, point.y - projY)
}

/**
 * 基于几何折线距离（默认 <= 10px）命中连线元素，兜底合成 dblclick 落在 <svg> 的场景。
 */
export function findConnectorAtPoint(
  elementMap: Readonly<Record<string, CanvasElement>>,
  connectors: readonly ConnectorElement[],
  point: Point,
  threshold = 10,
  labelsVisible = true,
): ConnectorElement | null {
  let best: { readonly connector: ConnectorElement; readonly dist: number } | null = null
  for (let i = connectors.length - 1; i >= 0; i -= 1) {
    const conn = connectors[i]!
    const fromEl = elementMap[conn.fromId]
    const toEl = elementMap[conn.toId]
    if (!fromEl || !toEl) continue
    const pts = routeEdge(conn, elementMap)
    // 被选中外框挡住时也能点到文字边缘。远景不绘制标签，不能命中隐藏区域。
    if (labelsVisible && conn.text) {
      const { mid } = resolveConnectorPath(conn, pts)
      const { x, y, width, height } = connectorLabelBox(mid, conn.text)
      if (point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height) return conn
    }
    for (let seg = 0; seg < pts.length - 1; seg += 1) {
      const dist = distancePointToSegment(point, pts[seg]!, pts[seg + 1]!)
      if (dist <= threshold && (best === null || dist < best.dist)) {
        best = { connector: conn, dist }
      }
    }
  }
  return best?.connector ?? null
}

/**
 * 构造连线端点更新补丁（重连或锚点调整），自动同步投影包围盒并拒绝自环。
 */
export function buildConnectorEndpointPatch(
  elementMap: Readonly<Record<string, CanvasElement>>,
  next: {
    readonly fromId: string
    readonly toId: string
    readonly fromAnchor: AnchorPosition
    readonly toAnchor: AnchorPosition
  },
): Record<string, unknown> | null {
  if (next.fromId === next.toId) return null
  const fromEl = elementMap[next.fromId]
  const toEl = elementMap[next.toId]
  if (
    !fromEl ||
    !toEl ||
    fromEl.type === 'connector' ||
    fromEl.type === 'scene' ||
    toEl.type === 'connector' ||
    toEl.type === 'scene'
  ) {
    return null
  }
  const endpoints = computeConnectorEndpoints(fromEl, toEl, next.fromAnchor, next.toAnchor)
  const minX = Math.min(endpoints.from.x, endpoints.to.x)
  const minY = Math.min(endpoints.from.y, endpoints.to.y)
  return {
    fromId: next.fromId,
    toId: next.toId,
    fromAnchor: next.fromAnchor,
    toAnchor: next.toAnchor,
    position: { x: minX, y: minY },
    size: {
      width: Math.abs(endpoints.to.x - endpoints.from.x),
      height: Math.abs(endpoints.to.y - endpoints.from.y),
    },
  }
}

/**
 * 一键反转连线方向（交换起点/终点与两侧锚点）。
 */
export function buildReverseConnectorPatch(
  connector: ConnectorElement,
  elementMap: Readonly<Record<string, CanvasElement>>,
): Record<string, unknown> | null {
  return buildConnectorEndpointPatch(elementMap, {
    fromId: connector.toId,
    toId: connector.fromId,
    fromAnchor: connector.toAnchor ?? 'auto',
    toAnchor: connector.fromAnchor ?? 'auto',
  })
}
