/**
 * 按选区内连线流向做分层排版（issue #295）。
 *
 * 只移动非连线、非场景元素。环路用确定性的 DFS 回边删除拆成 DAG，
 * 再按最长路径分层，并用固定轮次的重心法减少交叉。
 * 结果围绕原选区包围盒中心摆放，能放进画板时整体平移夹取，不逐个挤叠。
 */

import type { CanvasElement } from '../../shared/element'

export type FlowArrangeDirection = 'LR' | 'TB'

export interface FlowLayoutUpdate {
  readonly elementId: string
  readonly patch: {
    readonly position: { readonly x: number; readonly y: number }
  }
}

/** 层与层之间的主轴间距（上一层最宽/最高元素的外缘到下一层起点） */
export const FLOW_LAYER_GAP = 56

/** 同一层内沿交叉轴的间距 */
export const FLOW_NODE_GAP = 24

const DEFAULT_BOARD = { width: 1200, height: 800 }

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

interface PlacedNode {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * 计算流向分层后的位置补丁。
 * 位置没有变化的元素不会出现在结果里；连线与场景元素不会被移动。
 */
export function computeFlowLayoutUpdates(
  nodes: readonly CanvasElement[],
  connectors: readonly { readonly fromId: string; readonly toId: string }[],
  direction: FlowArrangeDirection,
  board: { readonly width: number; readonly height: number } = DEFAULT_BOARD,
): FlowLayoutUpdate[] {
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
  const fitted = fitToBoard(placed, flowNodes, board)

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

function uniqueEdges(
  connectors: readonly { readonly fromId: string; readonly toId: string }[],
  nodeIds: ReadonlySet<string>,
): FlowEdge[] {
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

/**
 * 按节点 id、出边终点 id 的固定顺序做 DFS。
 * 指向灰节点的回边被拆掉，自环在入图前已经丢掉。
 */
function breakCycles(nodeIds: readonly string[], edges: readonly FlowEdge[]): FlowEdge[] {
  const outgoing = new Map<string, FlowEdge[]>()
  for (const id of nodeIds) outgoing.set(id, [])
  for (const edge of edges) outgoing.get(edge.fromId)?.push(edge)

  const color = new Map<string, 0 | 1 | 2>()
  for (const id of nodeIds) color.set(id, 0)
  const removed = new Set<FlowEdge>()

  const visit = (id: string) => {
    color.set(id, 1)
    for (const edge of outgoing.get(id) ?? []) {
      const next = color.get(edge.toId) ?? 0
      if (next === 1) {
        removed.add(edge)
        continue
      }
      if (next === 0) visit(edge.toId)
    }
    color.set(id, 2)
  }

  for (const id of nodeIds) {
    if (color.get(id) === 0) visit(id)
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
): PlacedNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const mainCursor = { value: 0 }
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
        main: mainCursor.value,
        cross,
        width: node.width,
        height: node.height,
      })
      cross += (direction === 'LR' ? node.height : node.width) + FLOW_NODE_GAP
    }
    const span = cross - FLOW_NODE_GAP
    maxCrossSpan = Math.max(maxCrossSpan, span)
    mainCursor.value += mainSize + FLOW_LAYER_GAP
  }

  return drafts.map((draft) => {
    const crossSize = direction === 'LR' ? draft.height : draft.width
    const span = crossSpan(drafts, draft.main, direction)
    const centered = draft.cross + (maxCrossSpan - span) / 2
    const main = draft.main
    const cross = centered
    return direction === 'LR'
      ? {
          id: draft.id,
          x: main,
          y: cross,
          width: draft.width,
          height: crossSize,
        }
      : {
          id: draft.id,
          x: cross,
          y: main,
          width: crossSize,
          height: draft.height,
        }
  })
}

function crossSpan(
  drafts: readonly {
    readonly main: number
    readonly cross: number
    readonly width: number
    readonly height: number
  }[],
  main: number,
  direction: FlowArrangeDirection,
): number {
  const members = drafts.filter((draft) => draft.main === main)
  if (members.length === 0) return 0
  const last = members[members.length - 1]!
  const end = last.cross + (direction === 'LR' ? last.height : last.width)
  return end - members[0]!.cross
}

/**
 * 把从 (0,0) 起排的结果平移到原选区中心，再整体挪进画板。
 * 整组放得下时不改相对间距；放不下时才把单个元素夹到画板内。
 */
function fitToBoard(
  placed: readonly PlacedNode[],
  originals: readonly FlowNode[],
  board: { readonly width: number; readonly height: number },
): PlacedNode[] {
  if (placed.length === 0) return []
  const originBox = bounds(originals)
  const layoutBox = bounds(placed)
  let dx = originBox.centerX - layoutBox.centerX
  let dy = originBox.centerY - layoutBox.centerY

  const shifted = placed.map((node) => ({ ...node, x: node.x + dx, y: node.y + dy }))
  const shiftedBox = bounds(shifted)
  dx += shiftInside(shiftedBox.minX, shiftedBox.maxX, board.width)
  dy += shiftInside(shiftedBox.minY, shiftedBox.maxY, board.height)

  const groupFitsX = shiftedBox.maxX - shiftedBox.minX <= board.width
  const groupFitsY = shiftedBox.maxY - shiftedBox.minY <= board.height

  return placed.map((node) => {
    const x = node.x + dx
    const y = node.y + dy
    return {
      ...node,
      x: Math.round(groupFitsX ? x : clamp(x, node.width, board.width)),
      y: Math.round(groupFitsY ? y : clamp(y, node.height, board.height)),
    }
  })
}

function shiftInside(min: number, max: number, board: number): number {
  if (max - min > board) return -min
  if (min < 0) return -min
  if (max > board) return board - max
  return 0
}

function clamp(value: number, size: number, board: number): number {
  return Math.min(Math.max(0, value), Math.max(0, board - size))
}

function bounds(
  nodes: readonly {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }[],
): {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly centerX: number
  readonly centerY: number
} {
  const minX = Math.min(...nodes.map((node) => node.x))
  const minY = Math.min(...nodes.map((node) => node.y))
  const maxX = Math.max(...nodes.map((node) => node.x + node.width))
  const maxY = Math.max(...nodes.map((node) => node.y + node.height))
  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  }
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
