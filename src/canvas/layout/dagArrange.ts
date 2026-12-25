/**
 * 按选区内连线流向做分层排版（issue #295）。
 *
 * 只移动非连线、非场景元素。环路用确定性的 DFS 回边删除拆成 DAG，
 * 再按最长路径分层，并用固定轮次的重心法减少交叉。
 * 结果围绕原选区包围盒中心摆放，允许画布向四周扩张。
 */

import type { AnchorPosition, CanvasElement, ConnectorElement } from '../../shared/element'
import {
  computeConnectorEndpoints,
  computeElementBoundingBox,
  hasInvertedConcreteAnchors,
  isConcreteConnectorSide,
  resolveConnectorSides,
  type ConnectorSide,
} from '../../shared/geometry'
import { compactColumns, foldedCell } from './compactGrid'

export type FlowArrangeDirection = 'LR' | 'TB'

export interface FlowLayoutUpdate {
  readonly elementId: string
  readonly patch: {
    readonly position: { readonly x: number; readonly y: number }
  }
}

export interface ConnectorAnchorUpdate {
  readonly elementId: string
  readonly patch: {
    readonly fromAnchor?: AnchorPosition
    readonly toAnchor?: AnchorPosition
    readonly position: { readonly x: number; readonly y: number }
    readonly size: { readonly width: number; readonly height: number }
  }
}

/** 层与层之间的主轴间距（上一层最宽/最高元素的外缘到下一层起点） */
export const FLOW_LAYER_GAP = 56

/** 同一层内沿交叉轴的间距 */
export const FLOW_NODE_GAP = 24

/** 重心法来回扫描的固定轮次，避免依赖收敛判定 */
const CROSSING_SWEEPS = 4

interface FlowNode {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface FlowEdge {
  readonly fromId: string
  readonly toId: string
}

interface FlowArea {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/**
 * 计算流向分层后的位置补丁。
 * 位置没有变化的元素不会出现在结果里；连线与场景元素不会被移动。
 * 传入安全区时，上下固定行净空不足返回 null，区别于位置无变化的空补丁。
 */
export function computeFlowLayoutUpdates(
  nodes: readonly CanvasElement[],
  connectors: readonly FlowEdge[],
  direction: FlowArrangeDirection,
  fixed?: readonly CanvasElement[],
  longChain?: 'fold' | 'straight',
): FlowLayoutUpdate[]
export function computeFlowLayoutUpdates(
  nodes: readonly CanvasElement[],
  connectors: readonly FlowEdge[],
  direction: FlowArrangeDirection,
  fixed: readonly CanvasElement[],
  longChain: 'fold' | 'straight',
  area: FlowArea,
): FlowLayoutUpdate[] | null
export function computeFlowLayoutUpdates(
  nodes: readonly CanvasElement[],
  connectors: readonly FlowEdge[],
  direction: FlowArrangeDirection,
  fixed: readonly CanvasElement[] = [],
  longChain: 'fold' | 'straight' = 'fold',
  area?: FlowArea,
): FlowLayoutUpdate[] | null {
  const movable = nodes.filter(
    (element) => element.type !== 'connector' && element.type !== 'scene',
  )
  if (movable.length === 0) return []

  const flowNodes: FlowNode[] = movable
    .map((element) => ({
      id: element.id,
      x: element.position.x,
      y: element.position.y,
      width: element.size.width,
      height: element.size.height,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const nodeIds = new Set(flowNodes.map((node) => node.id))
  const edges = uniqueEdges(connectors, nodeIds)
  const dagEdges = breakCycles(
    flowNodes.map((node) => node.id),
    edges,
  )
  const layers = assignLayers(
    flowNodes.map((node) => node.id),
    dagEdges,
  )
  const ordered = reduceCrossings(layers, dagEdges)
  const placed = placeLayers(flowNodes, ordered, direction)
  // 每层一个节点且仅有相邻层的边才是单链，分叉、跨层连线和回路仍按原方向排布。
  const singleChain = layers.length === flowNodes.length && edges.length === flowNodes.length - 1
  const arrangement =
    singleChain && longChain === 'fold' ? foldLongChain(placed, direction) : placed
  const fitted = centerGroup(arrangement, flowNodes, fixed, area)
  if (!fitted) return null

  const origin = new Map(flowNodes.map((node) => [node.id, node]))
  const updates: FlowLayoutUpdate[] = []
  for (const node of fitted) {
    const previous = origin.get(node.id)
    if (previous === undefined) continue
    if (node.x === previous.x && node.y === previous.y) continue
    updates.push({
      elementId: node.id,
      patch: { position: { x: node.x, y: node.y } },
    })
  }
  updates.sort((a, b) => (a.elementId < b.elementId ? -1 : a.elementId > b.elementId ? 1 : 0))
  return updates
}

/** 复用自由建图的折行顺序，按 #337 的安全区和最低可读缩放决定是否转弯。 */
function foldLongChain(chain: FlowNode[], direction: FlowArrangeDirection): FlowNode[] {
  const horizontal = direction === 'LR'
  const last = chain[chain.length - 1]!
  const span = horizontal ? last.x + last.width : last.y + last.height
  const available = horizontal ? 1000 : 650
  if (chain.length <= 6 || available / span >= 0.38) return chain

  const width = Math.max(...chain.map((node) => node.width))
  const height = Math.max(...chain.map((node) => node.height))
  const columns = compactColumns(chain.length, width, height, FLOW_LAYER_GAP, FLOW_LAYER_GAP)
  const runLength = horizontal ? columns : Math.ceil(chain.length / columns)
  return chain.map((node, index) => {
    const { col, row } = foldedCell(index, runLength)
    return {
      ...node,
      x: (horizontal ? col : row) * (width + FLOW_LAYER_GAP) + (width - node.width) / 2,
      y: (horizontal ? row : col) * (height + FLOW_LAYER_GAP) + (height - node.height) / 2,
    }
  })
}

function uniqueEdges(connectors: readonly FlowEdge[], nodeIds: ReadonlySet<string>): FlowEdge[] {
  const seen = new Set<string>()
  const edges: FlowEdge[] = []
  const sorted = [...connectors].sort((a, b) => {
    if (a.fromId !== b.fromId) return a.fromId < b.fromId ? -1 : 1
    if (a.toId !== b.toId) return a.toId < b.toId ? -1 : 1
    return 0
  })
  for (const connector of sorted) {
    if (connector.fromId === connector.toId) continue
    if (!nodeIds.has(connector.fromId) || !nodeIds.has(connector.toId)) continue
    const key = `${connector.fromId}\0${connector.toId}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push({ fromId: connector.fromId, toId: connector.toId })
  }
  return edges
}

/** 离线修复只对无环分量执行分层。保留自环参与判断。 */
export function hasFlowCycle(nodeIds: readonly string[], edges: readonly FlowEdge[]): boolean {
  return breakCycles(nodeIds, edges).length !== edges.length
}

/**
 * 按节点 id、出边终点 id 的固定顺序做 DFS。
 * 指向灰节点的回边被拆掉。排版入口提前移除自环，检测入口将其视为回路。
 */
function breakCycles(nodeIds: readonly string[], edges: readonly FlowEdge[]): FlowEdge[] {
  const outgoing = new Map<string, FlowEdge[]>()
  for (const id of nodeIds) outgoing.set(id, [])
  for (const edge of edges) outgoing.get(edge.fromId)?.push(edge)

  const color = new Map<string, 0 | 1 | 2>()
  for (const id of nodeIds) color.set(id, 0)
  const removed = new Set<FlowEdge>()

  // 显式栈保留逐边访问顺序，深链不占用 JS 调用栈。
  for (const id of nodeIds) {
    if (color.get(id) !== 0) continue
    const stack = [{ id, index: 0 }]
    color.set(id, 1)
    while (stack.length) {
      const frame = stack[stack.length - 1]!
      const edge = outgoing.get(frame.id)?.[frame.index++]
      if (!edge) {
        color.set(frame.id, 2)
        stack.pop()
      } else if (color.get(edge.toId) === 1) {
        removed.add(edge)
      } else if (color.get(edge.toId) === 0) {
        color.set(edge.toId, 1)
        stack.push({ id: edge.toId, index: 0 })
      }
    }
  }
  return edges.filter((edge) => !removed.has(edge))
}

/** 最长路径分层。入度为 0 的节点（含孤立点）落在第 0 层。 */
function assignLayers(nodeIds: readonly string[], edges: readonly FlowEdge[]): string[][] {
  const successors = new Map<string, string[]>()
  const indegree = new Map<string, number>()
  for (const id of nodeIds) {
    successors.set(id, [])
    indegree.set(id, 0)
  }
  for (const edge of edges) {
    successors.get(edge.fromId)?.push(edge.toId)
    indegree.set(edge.toId, (indegree.get(edge.toId) ?? 0) + 1)
  }
  for (const targets of successors.values()) targets.sort()

  const ready = nodeIds.filter((id) => (indegree.get(id) ?? 0) === 0)
  const topo: string[] = []
  while (ready.length > 0) {
    const id = ready.shift()!
    topo.push(id)
    for (const target of successors.get(id) ?? []) {
      const next = (indegree.get(target) ?? 0) - 1
      indegree.set(target, next)
      if (next === 0) insertSorted(ready, target)
    }
  }

  const layerOf = new Map<string, number>()
  const predecessors = incoming(nodeIds, edges)
  for (const id of topo.length === nodeIds.length ? topo : nodeIds) {
    let layer = 0
    for (const source of predecessors.get(id) ?? []) {
      layer = Math.max(layer, (layerOf.get(source) ?? 0) + 1)
    }
    layerOf.set(id, layer)
  }

  const count = Math.max(0, ...layerOf.values()) + (nodeIds.length > 0 ? 1 : 0)
  const layers: string[][] = Array.from({ length: count }, () => [])
  for (const id of nodeIds) layers[layerOf.get(id) ?? 0]!.push(id)
  return layers.filter((layer) => layer.length > 0)
}

/** 固定轮次的重心排序。无邻居的节点保持当前序号，并列时按 id。 */
function reduceCrossings(layers: readonly string[][], edges: readonly FlowEdge[]): string[][] {
  const ordered = layers.map((layer) => [...layer].sort())
  const predecessors = incoming(ordered.flat(), edges)
  const successors = new Map<string, string[]>()
  for (const id of ordered.flat()) successors.set(id, [])
  for (const edge of edges) successors.get(edge.fromId)?.push(edge.toId)

  for (let sweep = 0; sweep < CROSSING_SWEEPS; sweep += 1) {
    if (sweep % 2 === 0) {
      for (let index = 1; index < ordered.length; index += 1) {
        ordered[index] = sortByBarycenter(ordered[index]!, ordered[index - 1]!, predecessors)
      }
    } else {
      for (let index = ordered.length - 2; index >= 0; index -= 1) {
        ordered[index] = sortByBarycenter(ordered[index]!, ordered[index + 1]!, successors)
      }
    }
  }
  return ordered
}

function sortByBarycenter(
  layer: readonly string[],
  neighborLayer: readonly string[],
  neighborsOf: ReadonlyMap<string, readonly string[]>,
): string[] {
  const indexOf = new Map(neighborLayer.map((id, index) => [id, index]))
  return [...layer].sort((a, b) => {
    const left = barycenter(a, neighborsOf, indexOf, layer.indexOf(a))
    const right = barycenter(b, neighborsOf, indexOf, layer.indexOf(b))
    if (left !== right) return left - right
    return a < b ? -1 : a > b ? 1 : 0
  })
}

function barycenter(
  id: string,
  neighborsOf: ReadonlyMap<string, readonly string[]>,
  indexOf: ReadonlyMap<string, number>,
  fallback: number,
): number {
  const neighbors = (neighborsOf.get(id) ?? []).filter((neighbor) => indexOf.has(neighbor))
  if (neighbors.length === 0) return fallback
  const sum = neighbors.reduce((total, neighbor) => total + (indexOf.get(neighbor) ?? 0), 0)
  return sum / neighbors.length
}

function placeLayers(
  nodes: readonly FlowNode[],
  layers: readonly string[][],
  direction: FlowArrangeDirection,
): FlowNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  let mainCursor = 0
  const spans = new Map<number, number>()
  const drafts: Array<{ id: string; main: number; cross: number; width: number; height: number }> =
    []
  let maxCrossSpan = 0

  for (const layer of layers) {
    const members = layer
      .map((id) => byId.get(id))
      .filter((node): node is FlowNode => node !== undefined)
    if (members.length === 0) continue
    const mainSize = Math.max(
      ...members.map((node) => (direction === 'LR' ? node.width : node.height)),
    )
    let cross = 0
    for (const node of members) {
      drafts.push({
        id: node.id,
        main: mainCursor,
        cross,
        width: node.width,
        height: node.height,
      })
      cross += (direction === 'LR' ? node.height : node.width) + FLOW_NODE_GAP
    }
    const span = cross - FLOW_NODE_GAP
    spans.set(mainCursor, span)
    maxCrossSpan = Math.max(maxCrossSpan, span)
    mainCursor += mainSize + FLOW_LAYER_GAP
  }

  return drafts.map((draft) => {
    const cross = draft.cross + (maxCrossSpan - spans.get(draft.main)!) / 2
    const { id, main, width, height } = draft
    return direction === 'LR'
      ? { id, x: main, y: cross, width, height }
      : { id, x: cross, y: main, width, height }
  })
}

/** 层布局从 (0,0) 起排。只对整组平移量取整，保留分数尺寸及间距。 */
function centerGroup(
  placed: readonly FlowNode[],
  originals: readonly FlowNode[],
  fixed: readonly CanvasElement[],
  area?: FlowArea,
): FlowNode[] | null {
  const center = (nodes: readonly FlowNode[], axis: 'x' | 'y', size: 'width' | 'height') => {
    let min = Infinity
    let max = -Infinity
    for (const node of nodes) {
      min = Math.min(min, node[axis])
      max = Math.max(max, node[axis] + node[size])
    }
    return (min + max) / 2
  }
  let dx = Math.round(center(originals, 'x', 'width') - center(placed, 'x', 'width'))
  const centeredY = Math.round(center(originals, 'y', 'height') - center(placed, 'y', 'height'))
  const left = Math.min(...placed.map((node) => node.x))
  const right = Math.max(...placed.map((node) => node.x + node.width))
  if (area) dx = Math.max(area.left - left, Math.min(dx, area.right - right))
  // 折行会改变整组高度，给原先独占首行或末行的标题留出间距。
  const top = Math.min(...originals.map((node) => node.y))
  const bottom = Math.max(...originals.map((node) => node.y + node.height))
  const newTop = Math.min(...placed.map((node) => node.y))
  const newBottom = Math.max(...placed.map((node) => node.y + node.height))
  let minY = area ? area.top - newTop : -Infinity
  let maxY = Infinity
  // 独立标题所属行覆盖安全区和正向扩展部分，避免列宽收窄后再次整理丢失左对齐标题。
  const rowLeft = area ? area.left - FLOW_NODE_GAP : -Infinity
  const rowRight = area ? Math.max(area.right, dx + right) + FLOW_NODE_GAP : Infinity
  for (const element of fixed) {
    if (element.type !== 'text' && element.type !== 'shape') continue
    if (element.position.x > rowRight || element.position.x + element.size.width < rowLeft) continue
    const y = element.position.y
    const end = y + element.size.height
    if (end <= top) minY = Math.max(minY, end + FLOW_NODE_GAP - newTop)
    if (y >= bottom) maxY = Math.min(maxY, y - FLOW_NODE_GAP - newBottom)
  }
  // 固定行和安全起点是硬边界，画板底边仅在剩余空间足够时生效。
  if (area) {
    if (minY > maxY) return null
    maxY = Math.min(maxY, area.bottom - newBottom)
  }
  // 画布选区命令继续沿用整像素平移，工具保留固定行与安全区的实际小数边界。
  const dy = area
    ? Math.max(minY, Math.min(centeredY, maxY))
    : Math.max(Math.ceil(minY), Math.min(centeredY, Math.floor(maxY)))
  return placed.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy }))
}

function incoming(nodeIds: readonly string[], edges: readonly FlowEdge[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const id of nodeIds) map.set(id, [])
  for (const edge of edges) map.get(edge.toId)?.push(edge.fromId)
  return map
}

function insertSorted(queue: string[], id: string): void {
  const index = queue.findIndex((item) => item > id)
  if (index === -1) queue.push(id)
  else queue.splice(index, 0, id)
}

function desiredLayeredSides(
  from: CanvasElement,
  to: CanvasElement,
  direction: FlowArrangeDirection,
): { readonly fromSide: ConnectorSide; readonly toSide: ConnectorSide } {
  const boxFrom = computeElementBoundingBox(from)
  const boxTo = computeElementBoundingBox(to)
  if (direction === 'TB') {
    if (boxFrom.y + boxFrom.height <= boxTo.y) return { fromSide: 'bottom', toSide: 'top' }
    if (boxTo.y + boxTo.height <= boxFrom.y) return { fromSide: 'top', toSide: 'bottom' }
  } else {
    if (boxFrom.x + boxFrom.width <= boxTo.x) return { fromSide: 'right', toSide: 'left' }
    if (boxTo.x + boxTo.width <= boxFrom.x) return { fromSide: 'left', toSide: 'right' }
  }
  return resolveConnectorSides(from, to)
}

function isConcreteAnchorMisaligned(
  from: CanvasElement,
  to: CanvasElement,
  fromAnchor: AnchorPosition | undefined,
  toAnchor: AnchorPosition | undefined,
): boolean {
  if (hasInvertedConcreteAnchors(from, to, fromAnchor, toAnchor)) return true
  const boxFrom = computeElementBoundingBox(from)
  const boxTo = computeElementBoundingBox(to)
  const gapX =
    boxFrom.x + boxFrom.width <= boxTo.x
      ? boxTo.x - (boxFrom.x + boxFrom.width)
      : boxTo.x + boxTo.width <= boxFrom.x
        ? boxFrom.x - (boxTo.x + boxTo.width)
        : 0
  const gapY =
    boxFrom.y + boxFrom.height <= boxTo.y
      ? boxTo.y - (boxFrom.y + boxFrom.height)
      : boxTo.y + boxTo.height <= boxFrom.y
        ? boxFrom.y - (boxTo.y + boxTo.height)
        : 0
  const dx = boxTo.x + boxTo.width / 2 - (boxFrom.x + boxFrom.width / 2)
  const dy = boxTo.y + boxTo.height / 2 - (boxFrom.y + boxFrom.height / 2)
  const pointsAway = (side: ConnectorSide, deltaX: number, deltaY: number) => {
    if (side === 'right') return deltaX < -1
    if (side === 'left') return deltaX > 1
    if (side === 'bottom') return deltaY < -1
    return deltaY > 1
  }
  if (isConcreteConnectorSide(fromAnchor) && pointsAway(fromAnchor, dx, dy)) {
    if (gapY > 0 && gapX <= 0 && (fromAnchor === 'top' || fromAnchor === 'bottom')) return true
    if (gapX > 0 && gapY <= 0 && (fromAnchor === 'left' || fromAnchor === 'right')) return true
  }
  if (isConcreteConnectorSide(toAnchor) && pointsAway(toAnchor, -dx, -dy)) {
    if (gapY > 0 && gapX <= 0 && (toAnchor === 'top' || toAnchor === 'bottom')) return true
    if (gapX > 0 && gapY <= 0 && (toAnchor === 'left' || toAnchor === 'right')) return true
  }
  return false
}

/**
 * 节点重排后刷新受影响的过期显式连线锚点并同步更新连线投影包围盒。
 * 选区内边按重排方向对齐，跨选区自由边仅在移动导致锚点反向或失配时刷新，
 * 保留 auto/center 与已经符合新布局方向的连线，避免无关事务噪音。
 */
export function computeConnectorAnchorUpdates(
  elements: Readonly<Record<string, CanvasElement>>,
  selectedIds: ReadonlySet<string>,
  direction?: FlowArrangeDirection,
): ConnectorAnchorUpdate[] {
  const connectors = Object.values(elements)
    .filter((el): el is ConnectorElement => {
      if (el.type !== 'connector') return false
      const fromIn = selectedIds.has(el.fromId)
      const toIn = selectedIds.has(el.toId)
      if (fromIn && toIn) return true
      return (fromIn || toIn) && !el.sceneId
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const updates: ConnectorAnchorUpdate[] = []
  for (const edge of connectors) {
    const hasFrom = isConcreteConnectorSide(edge.fromAnchor)
    const hasTo = isConcreteConnectorSide(edge.toAnchor)
    if (!hasFrom && !hasTo) continue
    const from = elements[edge.fromId]
    const to = elements[edge.toId]
    if (from === undefined || to === undefined) continue

    const bothSelected = selectedIds.has(edge.fromId) && selectedIds.has(edge.toId)
    const desired =
      bothSelected && direction !== undefined
        ? desiredLayeredSides(from, to, direction)
        : isConcreteAnchorMisaligned(from, to, edge.fromAnchor, edge.toAnchor)
          ? resolveConnectorSides(from, to)
          : null
    if (desired === null) continue

    const nextFromAnchor = hasFrom ? desired.fromSide : edge.fromAnchor
    const nextToAnchor = hasTo ? desired.toSide : edge.toAnchor
    if (nextFromAnchor === edge.fromAnchor && nextToAnchor === edge.toAnchor) continue

    const endpoints = computeConnectorEndpoints(
      from,
      to,
      nextFromAnchor ?? 'auto',
      nextToAnchor ?? 'auto',
    )
    updates.push({
      elementId: edge.id,
      patch: {
        ...(nextFromAnchor === undefined ? {} : { fromAnchor: nextFromAnchor }),
        ...(nextToAnchor === undefined ? {} : { toAnchor: nextToAnchor }),
        position: {
          x: Math.min(endpoints.from.x, endpoints.to.x),
          y: Math.min(endpoints.from.y, endpoints.to.y),
        },
        size: {
          width: Math.abs(endpoints.to.x - endpoints.from.x),
          height: Math.abs(endpoints.to.y - endpoints.from.y),
        },
      },
    })
  }
  return updates
}
