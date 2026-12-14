/**
 * Mermaid 解析图到原生画布元素的分层拓扑布局器（Sugiyama 分层 + 重心排序 + 既有内容避让）。
 *
 * 严格遵守存储层不变量：
 * 1. ShapeKind 仅使用 'rectangle' | 'circle' | 'diamond' | 'hexagon'（不触碰 src/shared/）。
 * 2. 所有节点与分组标题元素排在连线元素之前，保证单条 buildUserCreateTransaction 原子校验通过。
 * 3. 分组（subgraph）使用无重叠顶部标题 TextElement，不生成覆盖子节点的大自由外框，避免触发体检误报。
 */

import type {
  AnchorPosition,
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  ShapeElementStyle,
  ShapeKind,
  Size,
  TextElement,
} from '../../shared/element'
import { computeConnectorEndpoints } from '../../shared/geometry'
import { createId } from '../../shared/id'
import type {
  MermaidDirection,
  MermaidNodeVisualKind,
  MermaidParseSuccess,
  MermaidParsedNode,
} from './parser'

export interface MermaidCanvasBuildOptions {
  /** 画布现有元素列表：非空时自动将新生成图排布在现有内容右侧空白区，避免压盖 */
  readonly existingElements?: readonly CanvasElement[]
  /** 显式指定左上角基准起点（优先级高于 existingElements 自动推算） */
  readonly origin?: { readonly x: number; readonly y: number }
}

export interface MermaidCanvasBuildResult {
  /** 按「分组标题 → 图形节点 → 连线」顺序排列，可直接传入 buildUserCreateTransaction */
  readonly elements: readonly CanvasElement[]
  readonly headerElements: readonly TextElement[]
  readonly nodeElements: readonly ShapeElement[]
  readonly connectorElements: readonly ConnectorElement[]
  readonly bounds: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly warnings: readonly string[]
}

function estimateNodeSize(node: MermaidParsedNode): Size {
  const lines = node.label.split('\n')
  const longestChars = Math.max(
    ...lines.map((line) =>
      Array.from(line).reduce((acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 1.85 : 1), 0),
    ),
    4,
  )
  const textWidth = Math.round(longestChars * 9 + 44)
  const lineCount = Math.max(1, lines.length)

  if (node.kind === 'circle') {
    const diameter = Math.min(168, Math.max(88, Math.round(longestChars * 8.5 + 36)))
    return { width: diameter, height: diameter }
  }
  if (node.kind === 'diamond') {
    const width = Math.min(260, Math.max(156, Math.round(textWidth * 1.25)))
    const height = Math.max(70, 44 + lineCount * 20)
    return { width, height }
  }
  if (node.kind === 'hexagon') {
    const width = Math.min(250, Math.max(152, Math.round(textWidth * 1.15)))
    const height = Math.max(62, 38 + lineCount * 20)
    return { width, height }
  }

  const width = Math.min(256, Math.max(148, textWidth))
  const height = Math.max(54, 34 + lineCount * 20)
  return { width, height }
}

function mapVisualKindToShape(kind: MermaidNodeVisualKind): {
  readonly shapeKind: ShapeKind
  readonly style: ShapeElementStyle
} {
  switch (kind) {
    case 'box':
      return { shapeKind: 'rectangle', style: { borderRadius: 8 } }
    case 'rounded':
      return { shapeKind: 'rectangle', style: { borderRadius: 18 } }
    case 'stadium':
      return { shapeKind: 'rectangle', style: { borderRadius: 999 } }
    case 'circle':
      return { shapeKind: 'circle', style: {} }
    case 'diamond':
      return { shapeKind: 'diamond', style: {} }
    case 'hexagon':
      return { shapeKind: 'hexagon', style: {} }
  }
}

const DEFAULT_ARTBOARD_WIDTH = 1200
const DEFAULT_ARTBOARD_HEIGHT = 800

function computeOriginAvoidingExisting(existingElements?: readonly CanvasElement[]): {
  readonly x: number
  readonly y: number
} {
  const visible = (existingElements ?? []).filter(
    (el) => el.type !== 'scene' && el.type !== 'connector',
  )
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  for (const el of visible) {
    minY = Math.min(minY, el.position.y)
    maxX = Math.max(maxX, el.position.x + el.size.width)
  }
  return {
    x: Math.round(maxX + 120),
    y: Math.max(80, Math.round(minY)),
  }
}

function assignTopologicalRanks(parsed: MermaidParseSuccess): Map<string, number> {
  const nodeIds = parsed.nodes.map((n) => n.id)
  const inDegree = new Map<string, number>(nodeIds.map((id) => [id, 0]))
  const outgoing = new Map<string, string[]>(nodeIds.map((id) => [id, []]))

  for (const edge of parsed.edges) {
    if (!inDegree.has(edge.from) || !inDegree.has(edge.to)) continue
    outgoing.get(edge.from)!.push(edge.to)
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1)
  }

  const ranks = new Map<string, number>()
  const remaining = new Set<string>(nodeIds)
  const queue: string[] = nodeIds.filter((id) => (inDegree.get(id) ?? 0) === 0)

  for (const id of queue) {
    ranks.set(id, 0)
  }

  while (remaining.size > 0) {
    if (queue.length === 0) {
      // 有环图破环：挑选剩余节点中最早声明的一个作为新推进起点
      const fallbackId = nodeIds.find((id) => remaining.has(id))!
      const maxSeenRank = ranks.size > 0 ? Math.max(...ranks.values()) : -1
      ranks.set(fallbackId, Math.max(0, maxSeenRank))
      queue.push(fallbackId)
    }

    const current = queue.shift()!
    if (!remaining.has(current)) continue
    remaining.delete(current)
    const baseRank = ranks.get(current) ?? 0

    for (const next of outgoing.get(current) ?? []) {
      if (!remaining.has(next)) continue
      const candidateRank = baseRank + 1
      if (candidateRank > (ranks.get(next) ?? 0)) {
        ranks.set(next, candidateRank)
      }
      const nextDeg = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, nextDeg)
      if (nextDeg <= 0) {
        queue.push(next)
      }
    }
  }

  return ranks
}

function resolveConnectorAnchors(
  from: ShapeElement,
  to: ShapeElement,
  direction: MermaidDirection,
): { readonly fromAnchor: AnchorPosition; readonly toAnchor: AnchorPosition } {
  const fromCx = from.position.x + from.size.width / 2
  const fromCy = from.position.y + from.size.height / 2
  const toCx = to.position.x + to.size.width / 2
  const toCy = to.position.y + to.size.height / 2
  const dx = toCx - fromCx
  const dy = toCy - fromCy
  const isHorizontalFlow = direction === 'LR' || direction === 'RL'

  if (isHorizontalFlow) {
    if (Math.abs(dx) >= 32) {
      return dx >= 0
        ? { fromAnchor: 'right', toAnchor: 'left' }
        : { fromAnchor: 'left', toAnchor: 'right' }
    }
    return dy >= 0
      ? { fromAnchor: 'bottom', toAnchor: 'top' }
      : { fromAnchor: 'top', toAnchor: 'bottom' }
  }

  if (Math.abs(dy) >= 32) {
    return dy >= 0
      ? { fromAnchor: 'bottom', toAnchor: 'top' }
      : { fromAnchor: 'top', toAnchor: 'bottom' }
  }
  return dx >= 0
    ? { fromAnchor: 'right', toAnchor: 'left' }
    : { fromAnchor: 'left', toAnchor: 'right' }
}

export function buildCanvasElementsFromMermaid(
  parsed: MermaidParseSuccess,
  options?: MermaidCanvasBuildOptions,
): MermaidCanvasBuildResult {
  const hasSubgraphs = parsed.subgraphs.length > 0
  const rankGap = hasSubgraphs ? 76 : 66
  const crossGap = hasSubgraphs ? 56 : 44

  const ranks = assignTopologicalRanks(parsed)
  const maxRank = Math.max(0, ...ranks.values())
  const nodeById = new Map(parsed.nodes.map((n) => [n.id, n]))
  const declarationOrder = new Map(parsed.nodes.map((n, idx) => [n.id, idx]))
  const subgraphOrder = new Map(parsed.subgraphs.map((sg, idx) => [sg.id, idx]))

  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const node of parsed.nodes) {
    const r = ranks.get(node.id) ?? 0
    layers[r]!.push(node.id)
  }

  // 构建前驱表，用重心启发式 + subgraph 聚类排序降低连线交叉
  const incoming = new Map<string, string[]>(parsed.nodes.map((n) => [n.id, []]))
  for (const edge of parsed.edges) {
    incoming.get(edge.to)?.push(edge.from)
  }

  const orderIndex = new Map<string, number>()
  layers[0]!.sort((a, b) => {
    const sgA = subgraphOrder.get(nodeById.get(a)?.subgraphId ?? '') ?? 999
    const sgB = subgraphOrder.get(nodeById.get(b)?.subgraphId ?? '') ?? 999
    if (sgA !== sgB) return sgA - sgB
    return (declarationOrder.get(a) ?? 0) - (declarationOrder.get(b) ?? 0)
  })
  layers[0]!.forEach((id, idx) => orderIndex.set(id, idx))

  for (let r = 1; r <= maxRank; r += 1) {
    const layer = layers[r]!
    layer.sort((a, b) => {
      const sgA = subgraphOrder.get(nodeById.get(a)?.subgraphId ?? '') ?? 999
      const sgB = subgraphOrder.get(nodeById.get(b)?.subgraphId ?? '') ?? 999
      const predsA = (incoming.get(a) ?? []).filter((p) => orderIndex.has(p))
      const predsB = (incoming.get(b) ?? []).filter((p) => orderIndex.has(p))
      const baryA =
        predsA.length > 0
          ? predsA.reduce((sum, p) => sum + (orderIndex.get(p) ?? 0), 0) / predsA.length
          : (declarationOrder.get(a) ?? 0)
      const baryB =
        predsB.length > 0
          ? predsB.reduce((sum, p) => sum + (orderIndex.get(p) ?? 0), 0) / predsB.length
          : (declarationOrder.get(b) ?? 0)
      if (Math.abs(baryA - baryB) > 0.01) return baryA - baryB
      if (sgA !== sgB) return sgA - sgB
      return (declarationOrder.get(a) ?? 0) - (declarationOrder.get(b) ?? 0)
    })
    layer.forEach((id, idx) => orderIndex.set(id, idx))
  }

  const sizes = new Map<string, Size>(parsed.nodes.map((n) => [n.id, estimateNodeSize(n)]))
  const isHorizontal = parsed.direction === 'LR' || parsed.direction === 'RL'
  const isReversed = parsed.direction === 'BT' || parsed.direction === 'RL'
  const orderedLayers = isReversed ? [...layers].reverse() : layers

  // 为含 subgraph 的首行留出顶部标题净空
  const topTitleReserve = hasSubgraphs ? 36 : 0

  // 计算每一层的厚度与总跨度，使各层沿中轴对称对齐
  const layerThicknesses = orderedLayers.map((layer) =>
    layer.length === 0
      ? 0
      : Math.max(
          ...layer.map((id) => {
            const sz = sizes.get(id)!
            return isHorizontal ? sz.width : sz.height
          }),
        ),
  )
  const layerSpans = orderedLayers.map((layer) => {
    if (layer.length === 0) return 0
    const sum = layer.reduce((acc, id) => {
      const sz = sizes.get(id)!
      return acc + (isHorizontal ? sz.height : sz.width)
    }, 0)
    return sum + crossGap * Math.max(0, layer.length - 1)
  })
  const maxSpan = Math.max(200, ...layerSpans)
  const nonEmptyLayers = layerThicknesses.filter((t) => t > 0)
  const totalPrimarySpan =
    nonEmptyLayers.reduce((acc, t) => acc + t, 0) + rankGap * Math.max(0, nonEmptyLayers.length - 1)

  const hasExistingNodes = (options?.existingElements ?? []).some(
    (el) => el.type !== 'scene' && el.type !== 'connector',
  )
  const diagramWidth = isHorizontal ? totalPrimarySpan : maxSpan
  const diagramHeight = (isHorizontal ? maxSpan : totalPrimarySpan) + topTitleReserve
  const origin =
    options?.origin ??
    (hasExistingNodes
      ? computeOriginAvoidingExisting(options?.existingElements)
      : {
          x: Math.max(64, Math.round((DEFAULT_ARTBOARD_WIDTH - diagramWidth) / 2)),
          y: Math.max(48, Math.round((DEFAULT_ARTBOARD_HEIGHT - diagramHeight) / 2)),
        })

  const shapeByTokenId = new Map<string, ShapeElement>()
  const nodeElements: ShapeElement[] = []
  let primaryCursor = 0

  orderedLayers.forEach((layer, layerIdx) => {
    const thickness = layerThicknesses[layerIdx] ?? 0
    const span = layerSpans[layerIdx] ?? 0
    let secondaryCursor = (maxSpan - span) / 2

    for (const tokenId of layer) {
      const parsedNode = nodeById.get(tokenId)!
      const sz = sizes.get(tokenId)!
      const { shapeKind, style } = mapVisualKindToShape(parsedNode.kind)

      const x = isHorizontal
        ? Math.round(origin.x + primaryCursor + (thickness - sz.width) / 2)
        : Math.round(origin.x + secondaryCursor)
      const y = isHorizontal
        ? Math.round(origin.y + topTitleReserve + secondaryCursor)
        : Math.round(origin.y + topTitleReserve + primaryCursor + (thickness - sz.height) / 2)

      const shape: ShapeElement = {
        id: `el-${createId('id')}`,
        type: 'shape',
        shapeKind,
        position: { x, y },
        size: sz,
        text: parsedNode.label,
        style,
      }
      shapeByTokenId.set(tokenId, shape)
      nodeElements.push(shape)
      secondaryCursor += (isHorizontal ? sz.height : sz.width) + crossGap
    }

    primaryCursor += thickness + rankGap
  })

  // 生成无重叠的 subgraph 分组标题 TextElement（紧贴该组最上方节点之上 38px）
  const headerElements: TextElement[] = []
  const occupiedHeaders: Array<{ x: number; y: number; width: number; height: number }> = []
  for (const sg of parsed.subgraphs) {
    const members = parsed.nodes
      .filter((n) => n.subgraphId === sg.id)
      .map((n) => shapeByTokenId.get(n.id))
      .filter((el): el is ShapeElement => el !== undefined)
    if (members.length === 0) continue

    const minX = Math.min(...members.map((m) => m.position.x))
    const maxX = Math.max(...members.map((m) => m.position.x + m.size.width))
    const minY = Math.min(...members.map((m) => m.position.y))
    const width = Math.max(160, Math.min(320, maxX - minX))
    let headerY = minY - 32
    for (const prev of occupiedHeaders) {
      const horizOverlap = minX < prev.x + prev.width + 12 && minX + width + 12 > prev.x
      const vertOverlap = Math.abs(headerY - prev.y) < 32
      if (horizOverlap && vertOverlap) {
        headerY = prev.y - 34
      }
    }
    occupiedHeaders.push({ x: minX, y: headerY, width, height: 28 })
    headerElements.push({
      id: `el-${createId('id')}`,
      type: 'text',
      position: { x: Math.round(minX), y: Math.round(headerY) },
      size: { width: Math.round(width), height: 28 },
      text: `▸ ${sg.title}`,
      style: {
        fontSize: 14,
        fontWeight: 700,
        textAlign: 'left',
      },
    })
  }

  // 生成连线元素
  const connectorElements: ConnectorElement[] = []
  for (const edge of parsed.edges) {
    const fromShape = shapeByTokenId.get(edge.from)
    const toShape = shapeByTokenId.get(edge.to)
    if (!fromShape || !toShape || fromShape.id === toShape.id) continue

    const { fromAnchor, toAnchor } = resolveConnectorAnchors(fromShape, toShape, parsed.direction)
    const endpoints = computeConnectorEndpoints(fromShape, toShape, fromAnchor, toAnchor)
    const minX = Math.min(endpoints.from.x, endpoints.to.x)
    const minY = Math.min(endpoints.from.y, endpoints.to.y)

    connectorElements.push({
      id: `el-${createId('id')}`,
      type: 'connector',
      fromId: fromShape.id,
      toId: toShape.id,
      fromAnchor,
      toAnchor,
      position: { x: Math.round(minX), y: Math.round(minY) },
      size: {
        width: Math.max(2, Math.round(Math.abs(endpoints.to.x - endpoints.from.x))),
        height: Math.max(2, Math.round(Math.abs(endpoints.to.y - endpoints.from.y))),
      },
      ...(edge.label.length > 0 ? { text: edge.label } : {}),
      style: {
        strokeStyle: edge.strokeStyle,
        arrowStart: edge.arrowStart,
        arrowEnd: edge.arrowEnd,
      },
    })
  }

  const spatialItems = [...headerElements, ...nodeElements]
  const minBoundX = Math.min(...spatialItems.map((el) => el.position.x))
  const minBoundY = Math.min(...spatialItems.map((el) => el.position.y))
  const maxBoundX = Math.max(...spatialItems.map((el) => el.position.x + el.size.width))
  const maxBoundY = Math.max(...spatialItems.map((el) => el.position.y + el.size.height))

  return {
    elements: [...headerElements, ...nodeElements, ...connectorElements],
    headerElements,
    nodeElements,
    connectorElements,
    bounds: {
      x: minBoundX,
      y: minBoundY,
      width: Math.max(1, maxBoundX - minBoundX),
      height: Math.max(1, maxBoundY - minBoundY),
    },
    warnings: parsed.warnings,
  }
}
