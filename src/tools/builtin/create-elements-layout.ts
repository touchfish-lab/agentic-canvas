import {
  duplicatePartitionTitle,
  partitionContentTop,
  partitionTitleBox,
} from '../../canvas/layout/partitionGrid'
import { containsChild, encloses } from '../../canvas/layout/spatial'
import { directedConnector } from '../../canvas/layout/connectorDirection'
import { domainLayout, isDomain, type DomainLayout } from '../../canvas/layout/domain'
import {
  compactColumns,
  compactRanks,
  foldedCell,
  WORKSPACE_RATIO,
} from '../../canvas/layout/compactGrid'
import { fitCard } from '../../canvas/layout/measure'
/**
 * create_elements 自由建图护航引擎：
 * 1. 按文本与图形种类自动测算可读节点尺寸（autoSize）；
 * 2. 声明式图谱自动布局（layered-lr / layered-tb / radial / grid），让 AI 专注语义与视觉风格而不必手算像素坐标；
 * 3. 写入前批内与存量元素防重叠推开（avoidOverlap），保留刻意包裹子节点的背景容器框。
 */

import type { AnchorPosition, CanvasElement, ShapeElement, ShapeKind } from '../../shared/element'

export type CreateElementsLayoutMode =
  DomainLayout | 'none' | 'layered-lr' | 'layered-tb' | 'radial' | 'grid'

export const CREATE_ELEMENTS_LAYOUT_MODES: readonly CreateElementsLayoutMode[] = [
  'none',
  'bracket',
  'swimlane',
  'roadmap',
  'layered-lr',
  'layered-tb',
  'radial',
  'grid',
]

export interface MutableLayoutDraft {
  readonly kind: 'text' | 'shape' | 'connector'
  readonly tempId: string
  position: { x: number; y: number }
  size: { width: number; height: number }
  readonly hasExplicitPosition: boolean
  readonly hasExplicitSize: boolean
  readonly isFlowStep?: boolean
  readonly text?: string
  readonly style: Record<string, unknown>
  readonly shapeKind?: ShapeKind
  readonly fromTempId?: string
  readonly toTempId?: string
  fromAnchor?: AnchorPosition
  toAnchor?: AnchorPosition
}

const SAFE = { left: 40, top: 40, right: 1160, bottom: 760 }
const MARGIN = 24
const CANVAS_W = 1200
const OVERLAP_GAP = 16

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function visualEmWidth(text: string): number {
  let total = 0
  for (const ch of text) {
    total += ch.charCodeAt(0) > 255 ? 1.02 : 0.58
  }
  return total
}

/** 按文本内容、字号与图形种类估算舒适可读尺寸 */
export function measureAutoSize(
  kind: 'text' | 'shape',
  text: string,
  shapeKind: ShapeKind | undefined,
  style: Readonly<Record<string, unknown>>,
  explicitSize?: { readonly width: number; readonly height: number },
): { width: number; height: number } {
  const fontSize =
    typeof style.fontSize === 'number' && Number.isFinite(style.fontSize) && style.fontSize > 0
      ? style.fontSize
      : 14
  const paragraphs = text.split(/\r?\n/)
  const maxParagraphPx = Math.max(1, ...paragraphs.map((line) => visualEmWidth(line) * fontSize))

  let width: number
  let height: number

  if (kind === 'text') {
    const isHeader = fontSize >= 20 && paragraphs.length <= 2
    width = isHeader
      ? clamp(Math.ceil(maxParagraphPx + 36), 160, 960)
      : clamp(Math.ceil(maxParagraphPx + 28), 110, 380)
    if (explicitSize !== undefined) width = Math.max(width, explicitSize.width)
    const usable = Math.max(40, width - 16)
    const lines = paragraphs.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil((visualEmWidth(line) * fontSize) / usable)),
      0,
    )
    height = Math.max(30, Math.ceil(lines * fontSize * 1.45 + 14))
  } else {
    const measuredWidth = clamp(Math.ceil(maxParagraphPx + 36), 124, 272)
    width = Math.max(measuredWidth, explicitSize?.width ?? 0)
    const usable = Math.max(40, width - 20)
    const lines = paragraphs.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil((visualEmWidth(line) * fontSize) / usable)),
      0,
    )
    const baseH = Math.max(46, Math.ceil(lines * fontSize * 1.42 + 22))

    if (shapeKind === 'diamond') {
      // 菱形内接矩形在上下 1/4 处宽度减半，需留足外扩比例避免文字贴边
      width = Math.max(clamp(Math.ceil(measuredWidth * 1.52), 148, 280), width)
      height = Math.max(82, Math.ceil(baseH * 1.46))
    } else if (shapeKind === 'circle') {
      width = Math.max(clamp(Math.ceil(measuredWidth * 1.12), 112, 230), width)
      height = Math.max(64, Math.ceil(baseH * 1.18))
    } else if (shapeKind === 'triangle' || shapeKind === 'star') {
      width = Math.max(clamp(Math.ceil(measuredWidth * 1.22), 124, 240), width)
      height = Math.max(72, Math.ceil(baseH * 1.25))
    } else {
      width = Math.max(measuredWidth, width)
      height = baseH
    }
  }

  if (explicitSize !== undefined) {
    return {
      width: Math.max(explicitSize.width, width),
      height: Math.max(explicitSize.height, height),
    }
  }
  return { width, height }
}

/** 构造节点邻接表（忽略指向不存在节点的边） */
function buildGraph(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
) {
  const byId = new Map(nodes.map((n) => [n.tempId, n]))
  const out = new Map<string, string[]>()
  const inc = new Map<string, string[]>()
  for (const node of nodes) {
    out.set(node.tempId, [])
    inc.set(node.tempId, [])
  }
  for (const conn of connectors) {
    const { fromTempId, toTempId, style } = conn
    if (fromTempId === undefined || toTempId === undefined || fromTempId === toTempId) continue
    // 仅调整图的遍历方向。无向关系沿用声明顺序建树，锚点仍按原始端点计算。
    const link = { fromId: fromTempId, toId: toTempId, style }
    const { fromId: from, toId: to } = directedConnector(link) ?? link
    if (!byId.has(from) || !byId.has(to)) continue
    out.get(from)!.push(to)
    inc.get(to)!.push(from)
  }
  return { byId, out, inc }
}

/** 拓扑最长路径分层（含环路安全破环），再按父节点重心排序减少连线交叉 */
function computeLayeredRanks(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
): MutableLayoutDraft[][] {
  const { byId, out, inc } = buildGraph(nodes, connectors)
  const inDegree = new Map<string, number>()
  for (const node of nodes) {
    inDegree.set(node.tempId, inc.get(node.tempId)!.length)
  }

  const rankOf = new Map<string, number>()
  const remaining = new Set(nodes.map((n) => n.tempId))
  const queue: string[] = []
  for (const node of nodes) {
    if (inDegree.get(node.tempId) === 0) {
      queue.push(node.tempId)
      rankOf.set(node.tempId, 0)
    }
  }

  while (remaining.size > 0) {
    if (queue.length === 0) {
      // 存在有向环：选取剩余入度最小的节点破环，放到下一个可用层
      let pick: string | undefined
      let bestDeg = Number.POSITIVE_INFINITY
      for (const id of remaining) {
        const deg = inDegree.get(id) ?? 0
        if (deg < bestDeg) {
          bestDeg = deg
          pick = id
        }
      }
      if (pick === undefined) break
      const parentRanks = inc
        .get(pick)!
        .map((p) => rankOf.get(p))
        .filter((r): r is number => r !== undefined)
      rankOf.set(pick, parentRanks.length > 0 ? Math.max(...parentRanks) + 1 : 0)
      queue.push(pick)
    }

    const current = queue.shift()!
    if (!remaining.has(current)) continue
    remaining.delete(current)
    const curRank = rankOf.get(current) ?? 0

    for (const next of out.get(current)!) {
      if (!remaining.has(next)) continue
      const candidateRank = curRank + 1
      rankOf.set(next, Math.max(rankOf.get(next) ?? 0, candidateRank))
      const nextDeg = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, nextDeg)
      if (nextDeg <= 0) queue.push(next)
    }
  }

  const maxRank = Math.max(0, ...rankOf.values())
  const layers: MutableLayoutDraft[][] = Array.from({ length: maxRank + 1 }, () => [])
  for (const node of nodes) {
    const r = rankOf.get(node.tempId) ?? 0
    layers[r]!.push(node)
  }

  // 重心排序减少相邻层连线交叉
  const orderIndex = new Map<string, number>()
  layers[0]?.forEach((node, idx) => orderIndex.set(node.tempId, idx))
  for (let r = 1; r < layers.length; r += 1) {
    const layer = layers[r]!
    layer.sort((a, b) => {
      const avg = (id: string) => {
        const parents = inc
          .get(id)!
          .map((p) => orderIndex.get(p))
          .filter((idx): idx is number => idx !== undefined)
        if (parents.length === 0) return Number.POSITIVE_INFINITY
        return parents.reduce((s, v) => s + v, 0) / parents.length
      }
      const diff = avg(a.tempId) - avg(b.tempId)
      return Number.isFinite(diff) && diff !== 0 ? diff : 0
    })
    layer.forEach((node, idx) => orderIndex.set(node.tempId, idx))
  }

  // 确保所有节点都被收纳（防御）
  void byId
  return layers.filter((layer) => layer.length > 0)
}

/** 将标题类无连线文本提取到顶部居中区域，释放主图排版空间 */
function splitHeaderTexts(
  nonConnectors: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
): {
  readonly headers: MutableLayoutDraft[]
  readonly graphNodes: MutableLayoutDraft[]
} {
  const connected = new Set<string>()
  for (const conn of connectors) {
    if (conn.fromTempId !== undefined) connected.add(conn.fromTempId)
    if (conn.toTempId !== undefined) connected.add(conn.toTempId)
  }
  const headers: MutableLayoutDraft[] = []
  const graphNodes: MutableLayoutDraft[] = []
  for (const node of nonConnectors) {
    if (node.kind === 'text' && !connected.has(node.tempId) && headers.length < 2) {
      headers.push(node)
    } else {
      graphNodes.push(node)
    }
  }
  if (nonConnectors.every((node) => node.kind === 'text') && !connected.size) {
    return { headers: [], graphNodes: [...nonConnectors] }
  }
  return { headers, graphNodes }
}

function placeHeaders(headers: readonly MutableLayoutDraft[], centerWidth: number): number {
  let cursorY = 36
  for (const header of headers) {
    const w = Math.max(header.size.width, 360)
    header.size = { width: w, height: header.size.height }
    header.position = { x: Math.round(Math.max(40, (centerWidth - w) / 2)), y: cursorY }
    cursorY += header.size.height + 8
  }
  return headers.length > 0 ? cursorY + 20 : SAFE.top
}

function layoutLayered(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
  direction: 'lr' | 'tb',
  topY: number,
): number {
  const ranks = computeLayeredRanks(nodes, connectors)
  const hasEdgeLabels = connectors.some((c) => c.text !== undefined && c.text.trim() !== '')
  if (nodes.length > 6 && ranks.length === 1) return layoutGrid(nodes, topY)

  // 显式流程沿指定主轴展开。通用长链按拓扑次序折行，转折处共享列或行。
  const canFold = !nodes.some((node) => node.isFlowStep)
  if (
    canFold &&
    nodes.length > 6 &&
    ranks.length === nodes.length &&
    connectors.length === nodes.length - 1
  ) {
    const ordered = ranks.flat()
    const width = Math.max(...nodes.map((node) => node.size.width))
    const height = Math.max(...nodes.map((node) => node.size.height))
    const gapX = hasEdgeLabels ? 92 : 60
    const gapY = hasEdgeLabels ? 96 : 72
    const cols = compactColumns(nodes.length, width, height, gapX, gapY)
    const rows = Math.ceil(nodes.length / cols)
    const totalW = cols * (width + gapX) - gapX
    const stageW = Math.max(CANVAS_W, totalW + 2 * SAFE.left)
    const cells = new Map<string, { col: number; row: number }>()
    ordered.forEach((node, index) => {
      const cell = foldedCell(index, direction === 'lr' ? cols : rows)
      const { col, row } = direction === 'lr' ? cell : { col: cell.row, row: cell.col }
      cells.set(node.tempId, { col, row })
      node.position = {
        x: Math.round((stageW - totalW + width - node.size.width) / 2 + col * (width + gapX)),
        y: Math.round(topY + (height - node.size.height) / 2 + row * (height + gapY)),
      }
    })
    for (const edge of connectors) {
      const from = cells.get(edge.fromTempId ?? '')!
      const to = cells.get(edge.toTempId ?? '')!
      if (from.col === to.col) {
        edge.fromAnchor ??= from.row < to.row ? 'bottom' : 'top'
        edge.toAnchor ??= from.row < to.row ? 'top' : 'bottom'
      } else {
        edge.fromAnchor ??= from.col < to.col ? 'right' : 'left'
        edge.toAnchor ??= from.col < to.col ? 'left' : 'right'
      }
    }
    return stageW
  }

  const layers = compactRanks(ranks, direction, hasEdgeLabels)

  if (direction === 'lr') {
    // 无限扩张画布：最多 8 层单行自然横向舒展（为边标签留足 92px 间距）；超长链路（> 8 层）自动折成 2 行 S 形
    const maxColsPerRow = 8
    const gapX = hasEdgeLabels ? 92 : 60
    const gapY = 26

    if (canFold && layers.length > maxColsPerRow) {
      const rowBands = Math.ceil(layers.length / maxColsPerRow)
      const colsPerBand = Math.ceil(layers.length / rowBands)
      const bandGapY = hasEdgeLabels ? 96 : 72
      const rankPos = new Map<string, { band: number; col: number; reversed: boolean }>()

      let bandTop = topY
      let maxRight = CANVAS_W
      for (let band = 0; band < rowBands; band += 1) {
        const slice = layers.slice(band * colsPerBand, (band + 1) * colsPerBand)
        const reversed = band % 2 === 1
        const visualLayers = reversed ? [...slice].reverse() : slice

        const colWidths = visualLayers.map((layer) => Math.max(...layer.map((n) => n.size.width)))
        const layerHeights = visualLayers.map(
          (layer) =>
            layer.reduce((s, n) => s + n.size.height, 0) + gapY * Math.max(0, layer.length - 1),
        )
        const bandH = Math.max(120, ...layerHeights)
        const totalW =
          colWidths.reduce((s, w) => s + w, 0) + gapX * Math.max(0, visualLayers.length - 1)
        const stageW = Math.max(CANVAS_W, totalW + SAFE.left * 2)
        let cursorX = Math.max(SAFE.left, Math.round((stageW - totalW) / 2))

        visualLayers.forEach((layer, vCol) => {
          const colW = colWidths[vCol]!
          const totalH = layerHeights[vCol]!
          let cursorY = bandTop + Math.round((bandH - totalH) / 2)
          layer.forEach((node) => {
            node.position = {
              x: Math.round(cursorX + (colW - node.size.width) / 2),
              y: Math.round(cursorY),
            }
            rankPos.set(node.tempId, { band, col: vCol, reversed })
            cursorY += node.size.height + gapY
          })
          cursorX += colW + gapX
        })
        maxRight = Math.max(maxRight, cursorX - gapX + SAFE.left)
        bandTop += bandH + bandGapY
      }

      const byId = new Map(nodes.map((n) => [n.tempId, n]))
      for (const conn of connectors) {
        if (conn.fromAnchor !== undefined && conn.toAnchor !== undefined) continue
        const from = byId.get(conn.fromTempId ?? '')
        const to = byId.get(conn.toTempId ?? '')
        if (from === undefined || to === undefined) continue
        const fp = rankPos.get(from.tempId)
        const tp = rankPos.get(to.tempId)
        if (fp !== undefined && tp !== undefined && fp.band !== tp.band) {
          conn.fromAnchor ??= tp.band > fp.band ? 'bottom' : 'top'
          conn.toAnchor ??= tp.band > fp.band ? 'top' : 'bottom'
        } else if (to.position.x >= from.position.x + from.size.width) {
          conn.fromAnchor ??= 'right'
          conn.toAnchor ??= 'left'
        } else if (from.position.x >= to.position.x + to.size.width) {
          conn.fromAnchor ??= 'left'
          conn.toAnchor ??= 'right'
        } else if (to.position.y >= from.position.y + from.size.height) {
          conn.fromAnchor ??= 'bottom'
          conn.toAnchor ??= 'top'
        } else if (from.position.y >= to.position.y + to.size.height) {
          conn.fromAnchor ??= 'top'
          conn.toAnchor ??= 'bottom'
        }
      }
      return maxRight
    }

    // 单行自然横向展开：不压扁节点、不吞噬边标签间距，超出 1200 时画布自动向右扩张
    const colWidths = layers.map((layer) => Math.max(...layer.map((n) => n.size.width)))
    const layerHeights = layers.map(
      (layer) =>
        layer.reduce((s, n) => s + n.size.height, 0) + gapY * Math.max(0, layer.length - 1),
    )
    const totalW = colWidths.reduce((s, w) => s + w, 0) + gapX * Math.max(0, layers.length - 1)
    const maxLayerH = Math.max(120, ...layerHeights)
    const stageW = Math.max(CANVAS_W, totalW + SAFE.left * 2)
    const stageH = Math.max(SAFE.bottom - topY, maxLayerH + 40)
    let cursorX = Math.max(SAFE.left, Math.round((stageW - totalW) / 2))

    layers.forEach((layer, colIdx) => {
      const colW = colWidths[colIdx]!
      const totalH = layerHeights[colIdx]!
      let cursorY = topY + Math.max(0, Math.round((stageH - totalH) / 2))
      layer.forEach((node) => {
        node.position = {
          x: Math.round(cursorX + (colW - node.size.width) / 2),
          y: Math.round(cursorY),
        }
        cursorY += node.size.height + gapY
      })
      cursorX += colW + gapX
    })

    const byId = new Map(nodes.map((n) => [n.tempId, n]))
    for (const conn of connectors) {
      if (conn.fromAnchor !== undefined && conn.toAnchor !== undefined) continue
      const from = byId.get(conn.fromTempId ?? '')
      const to = byId.get(conn.toTempId ?? '')
      if (from === undefined || to === undefined) continue
      if (to.position.x >= from.position.x + from.size.width) {
        conn.fromAnchor ??= 'right'
        conn.toAnchor ??= 'left'
      } else if (from.position.x >= to.position.x + to.size.width) {
        conn.fromAnchor ??= 'left'
        conn.toAnchor ??= 'right'
      } else if (to.position.y >= from.position.y + from.size.height) {
        conn.fromAnchor ??= 'bottom'
        conn.toAnchor ??= 'top'
      } else if (from.position.y >= to.position.y + to.size.height) {
        conn.fromAnchor ??= 'top'
        conn.toAnchor ??= 'bottom'
      }
    }
    return stageW
  }

  // layered-tb：自然纵向分层，超出 800/1200 时画布自动扩张
  const gapX = 36
  const gapY = hasEdgeLabels ? 72 : 52
  const rowHeights = layers.map((layer) => Math.max(...layer.map((n) => n.size.height)))
  const rowWidths = layers.map(
    (layer) => layer.reduce((s, n) => s + n.size.width, 0) + gapX * Math.max(0, layer.length - 1),
  )
  const totalH = rowHeights.reduce((s, h) => s + h, 0) + gapY * Math.max(0, layers.length - 1)
  const maxRowW = Math.max(120, ...rowWidths)
  const stageW = Math.max(CANVAS_W, maxRowW + SAFE.left * 2)
  const stageH = Math.max(SAFE.bottom - topY, totalH + 40)
  let cursorY = topY + Math.max(0, Math.round((stageH - totalH) / 2))

  layers.forEach((layer, rowIdx) => {
    const rowH = rowHeights[rowIdx]!
    const totalW = rowWidths[rowIdx]!
    let cursorX = Math.max(SAFE.left, Math.round((stageW - totalW) / 2))
    layer.forEach((node) => {
      node.position = {
        x: Math.round(cursorX),
        y: Math.round(cursorY + (rowH - node.size.height) / 2),
      }
      cursorX += node.size.width + gapX
    })
    cursorY += rowH + gapY
  })

  const byId = new Map(nodes.map((n) => [n.tempId, n]))
  for (const conn of connectors) {
    if (conn.fromAnchor !== undefined && conn.toAnchor !== undefined) continue
    const from = byId.get(conn.fromTempId ?? '')
    const to = byId.get(conn.toTempId ?? '')
    if (from === undefined || to === undefined) continue
    if (to.position.y >= from.position.y + from.size.height) {
      conn.fromAnchor ??= 'bottom'
      conn.toAnchor ??= 'top'
    } else if (from.position.y >= to.position.y + to.size.height) {
      conn.fromAnchor ??= 'top'
      conn.toAnchor ??= 'bottom'
    } else if (to.position.x >= from.position.x + from.size.width) {
      conn.fromAnchor ??= 'right'
      conn.toAnchor ??= 'left'
    } else if (from.position.x >= to.position.x + to.size.width) {
      conn.fromAnchor ??= 'left'
      conn.toAnchor ??= 'right'
    }
  }
  return stageW
}

export interface CreateElementsLayoutIssue {
  readonly path: string
  readonly message: string
}

/** 关系网沿圆周排列。相邻圆心的弦长至少为最大节点对角线加标签留白。 */
function layoutRing(nodes: readonly MutableLayoutDraft[], topY: number) {
  const diameter = Math.max(...nodes.map(({ size }) => Math.hypot(size.width, size.height)))
  const radius = (diameter + 64) / (2 * Math.sin(Math.PI / nodes.length))
  const centerX = Math.max(CANVAS_W / 2, SAFE.left + radius + diameter / 2)
  const centerY = topY + Math.max((SAFE.bottom - topY) / 2, radius + diameter / 2)
  nodes.forEach((node, index) => {
    const angle = (index * Math.PI * 2) / nodes.length
    node.position = {
      x: Math.round(centerX + Math.sin(angle) * radius - node.size.width / 2),
      y: Math.round(centerY - Math.cos(angle) * radius - node.size.height / 2),
    }
  })
}

/** 自由双翼放射布局：适合自由思维导图、概念发散与含跨分支连线的知识图谱 */
function layoutRadial(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
  topY: number,
): void {
  if (nodes.length <= 2) {
    layoutLayered(nodes, connectors, 'lr', topY)
    return
  }
  const { byId, out, inc } = buildGraph(nodes, connectors)
  // 选取入度为 0 且出度最大的中心节点，否则选总度数最高节点
  let root = nodes[0]!
  let bestScore = -1
  for (const node of nodes) {
    const inDeg = inc.get(node.tempId)!.length
    const outDeg = out.get(node.tempId)!.length
    const score = (inDeg === 0 ? 1000 : 0) + outDeg * 10 + inDeg
    if (score > bestScore) {
      bestScore = score
      root = node
    }
  }

  // BFS 建立生成树（跨分支边在渲染层自然保留，不破坏双翼树排版）
  const visited = new Set<string>([root.tempId])
  const childrenOf = new Map<string, MutableLayoutDraft[]>()
  for (const n of nodes) childrenOf.set(n.tempId, [])

  const queue: MutableLayoutDraft[] = [root]
  let degreeSum = 0
  while (queue.length > 0) {
    const cur = queue.shift()!
    const neighbors = new Set([...out.get(cur.tempId)!, ...inc.get(cur.tempId)!])
    degreeSum += neighbors.size
    for (const nextId of neighbors) {
      if (visited.has(nextId)) continue
      const nextNode = byId.get(nextId)
      if (nextNode === undefined) continue
      visited.add(nextId)
      childrenOf.get(cur.tempId)!.push(nextNode)
      queue.push(nextNode)
    }
  }
  // 双向边只计一次。连通分量的无向边数达到节点数即有环，沿圆周散布以保留跨分支关系。
  if (degreeSum / 2 >= visited.size) {
    layoutRing(nodes, topY)
    for (const edge of connectors) edge.style.pathStyle ??= 'bezier'
    return
  }
  // 孤立节点挂到中心作为一级外围节点，避免遗漏
  for (const node of nodes) {
    if (!visited.has(node.tempId)) {
      visited.add(node.tempId)
      childrenOf.get(root.tempId)!.push(node)
    }
  }

  const availH = SAFE.bottom - topY
  const rootW = clamp(root.size.width, 130, 180)
  const rootH = clamp(root.size.height, 48, 76)
  root.size = { width: rootW, height: rootH }
  root.position = {
    x: Math.round((CANVAS_W - rootW) / 2),
    y: Math.round(topY + (availH - rootH) / 2),
  }

  const l1All = childrenOf.get(root.tempId)!
  const rightBranches: MutableLayoutDraft[] = []
  const leftBranches: MutableLayoutDraft[] = []
  let rightWeight = 0
  let leftWeight = 0
  for (const branch of l1All) {
    const weight = Math.max(1, childrenOf.get(branch.tempId)!.length)
    if (rightWeight <= leftWeight) {
      rightBranches.push(branch)
      rightWeight += weight
    } else {
      leftBranches.push(branch)
      leftWeight += weight
    }
  }

  const sideOf = new Map<string, 'left' | 'right'>()
  const placeSide = (side: 'left' | 'right', branches: readonly MutableLayoutDraft[]) => {
    if (branches.length === 0) return
    const hasL2 = branches.some((b) => childrenOf.get(b.tempId)!.length > 0)
    const gap1 = 48
    const gap2 = 38
    const wingAvail =
      side === 'right'
        ? SAFE.right - (root.position.x + root.size.width + gap1)
        : root.position.x - gap1 - SAFE.left
    const l1W = hasL2 ? Math.min(168, Math.floor(wingAvail * 0.4)) : Math.min(340, wingAvail)
    const l2W = hasL2 ? Math.max(140, wingAvail - l1W - gap2) : 0
    const l1X =
      side === 'right' ? root.position.x + root.size.width + gap1 : root.position.x - gap1 - l1W
    const l2X = side === 'right' ? l1X + l1W + gap2 : SAFE.left

    const leafGap = 6
    const branchGap = 16
    const blocks = branches.map((b) => {
      sideOf.set(b.tempId, side)
      // 把更深层后代扁平汇总为该分支的二级叶子（保证 1200×800 安全区零越界）
      const leaves: MutableLayoutDraft[] = []
      const collect = (parent: MutableLayoutDraft) => {
        for (const child of childrenOf.get(parent.tempId)!) {
          sideOf.set(child.tempId, side)
          leaves.push(child)
          collect(child)
        }
      }
      collect(b)
      const leafSum =
        leaves.reduce((s, l) => s + l.size.height, 0) + Math.max(0, leaves.length - 1) * leafGap
      return { branch: b, leaves, blockH: Math.max(b.size.height, leafSum) }
    })

    const totalNat =
      blocks.reduce((s, b) => s + b.blockH, 0) + Math.max(0, blocks.length - 1) * branchGap
    const scale = totalNat > availH ? availH / totalNat : 1
    let effBranchGap = Math.max(12, Math.floor(branchGap * scale))
    let effLeafGap = Math.max(4, Math.floor(leafGap * scale))

    let scaled = blocks.map((b) => {
      const leafHeights = b.leaves.map((l) => Math.max(30, Math.floor(l.size.height * scale)))
      const leafSum =
        leafHeights.reduce((s, h) => s + h, 0) + Math.max(0, leafHeights.length - 1) * effLeafGap
      const bH =
        b.leaves.length > 0
          ? Math.min(b.branch.size.height, Math.max(36, leafSum))
          : Math.max(34, Math.floor(b.branch.size.height * scale))
      return { ...b, leafHeights, bH, blockH: Math.max(bH, leafSum) }
    })

    // 二次确定性压紧：确保 40~50 节点放射星图严格 <= availH 且零重叠
    let usedH =
      scaled.reduce((s, b) => s + b.blockH, 0) + Math.max(0, scaled.length - 1) * effBranchGap
    if (usedH > availH) {
      const totalSlots = scaled.reduce((s, b) => s + Math.max(1, b.leaves.length), 0)
      const totalLeafGaps = scaled.reduce((s, b) => s + Math.max(0, b.leaves.length - 1), 0)
      const gapProfiles: ReadonlyArray<readonly [number, number]> = [
        [10, 4],
        [6, 3],
        [3, 2],
        [2, 1],
      ]
      effBranchGap = 2
      effLeafGap = 1
      for (const [bGap, lGap] of gapProfiles) {
        const fixed = Math.max(0, scaled.length - 1) * bGap + totalLeafGaps * lGap
        if (availH - fixed >= totalSlots * 14) {
          effBranchGap = bGap
          effLeafGap = lGap
          break
        }
      }
      const fixedGaps = Math.max(0, scaled.length - 1) * effBranchGap + totalLeafGaps * effLeafGap
      const maxSlotH = Math.max(10, Math.floor((availH - fixedGaps) / Math.max(1, totalSlots)))
      scaled = scaled.map((b) => {
        if (b.leaves.length === 0) {
          const h = Math.min(b.bH, maxSlotH)
          return { ...b, bH: h, blockH: h }
        }
        const leafHeights = b.leafHeights.map((h) => Math.min(h, maxSlotH))
        const leafSum =
          leafHeights.reduce((s, h) => s + h, 0) + Math.max(0, leafHeights.length - 1) * effLeafGap
        const bH = Math.min(b.bH, leafSum)
        return { ...b, leafHeights, bH, blockH: Math.max(bH, leafSum) }
      })
      usedH =
        scaled.reduce((s, b) => s + b.blockH, 0) + Math.max(0, scaled.length - 1) * effBranchGap
    }
    let cursorY = topY + Math.max(0, Math.floor((availH - usedH) / 2))

    for (const block of scaled) {
      block.branch.size = { width: l1W, height: block.bH }
      block.branch.position = {
        x: Math.round(l1X),
        y: Math.round(cursorY + (block.blockH - block.bH) / 2),
      }
      const leafSum =
        block.leafHeights.reduce((s, h) => s + h, 0) +
        Math.max(0, block.leafHeights.length - 1) * effLeafGap
      let leafY = cursorY + (block.blockH - leafSum) / 2
      block.leaves.forEach((leaf, idx) => {
        const lh = block.leafHeights[idx]!
        leaf.size = { width: l2W, height: lh }
        leaf.position = { x: Math.round(l2X), y: Math.round(leafY) }
        leafY += lh + effLeafGap
      })
      cursorY += block.blockH + effBranchGap
    }
  }

  placeSide('right', rightBranches)
  placeSide('left', leftBranches)

  // 自动补齐平滑贝塞尔曲线与几何一致的方向锚点（跨分支回连按真实相对坐标取向，杜绝反向锚点回折）
  for (const conn of connectors) {
    const from = byId.get(conn.fromTempId ?? '')
    const to = byId.get(conn.toTempId ?? '')
    if (from === undefined || to === undefined) continue
    const toSide = sideOf.get(to.tempId)
    if (conn.fromAnchor === undefined && conn.toAnchor === undefined) {
      if (from.tempId === root.tempId && toSide === 'left') {
        conn.fromAnchor = 'left'
        conn.toAnchor = 'right'
      } else if (from.tempId === root.tempId && toSide === 'right') {
        conn.fromAnchor = 'right'
        conn.toAnchor = 'left'
      } else if (to.position.x >= from.position.x + from.size.width) {
        conn.fromAnchor = 'right'
        conn.toAnchor = 'left'
      } else if (from.position.x >= to.position.x + to.size.width) {
        conn.fromAnchor = 'left'
        conn.toAnchor = 'right'
      } else if (to.position.y >= from.position.y) {
        conn.fromAnchor = 'bottom'
        conn.toAnchor = 'top'
      } else {
        conn.fromAnchor = 'top'
        conn.toAnchor = 'bottom'
      }
    }
    if (conn.style.pathStyle === undefined) {
      conn.style.pathStyle = 'bezier'
    }
  }
}

/** 识别重复的「标题、连续卡片」分区，保留总标题和各组内的输入顺序。 */
function layoutSections(nodes: readonly MutableLayoutDraft[]) {
  const firstCard = nodes.findIndex((n) => n.kind === 'shape')
  if (firstCard < 1) return false
  const groups: { label: MutableLayoutDraft; cards: MutableLayoutDraft[] }[] = []
  for (const node of nodes.slice(firstCard - 1)) {
    if (node.kind === 'text') groups.push({ label: node, cards: [] })
    else groups.at(-1)!.cards.push(node)
  }
  if (groups.length < 2 || groups.some((group) => group.cards.length < 2)) return false

  const cards = groups.flatMap((group) => group.cards)
  const width = Math.max(...cards.map((n) => n.size.width))
  const height = Math.max(...cards.map((n) => n.size.height))
  const labelHeight = Math.max(...groups.map((group) => group.label.size.height))
  const count = Math.max(...groups.map((group) => group.cards.length))
  const across = groups.length === 2 ? 1 : Math.ceil(Math.sqrt(groups.length))
  const columns = across === 1 ? Math.min(5, count) : compactColumns(count, width, height, 24, 24)
  const sectionWidth = Math.max(
    columns * (width + 24) - 24,
    ...groups.map((group) => group.label.size.width),
  )
  const sectionHeight = labelHeight + 20 + Math.ceil(count / columns) * (height + 24) - 24
  const totalWidth = across * (sectionWidth + 56) - 56
  const stageWidth = Math.max(CANVAS_W, totalWidth + 2 * SAFE.left)
  const top = placeHeaders(nodes.slice(0, firstCard - 1), stageWidth)
  groups.forEach(({ label, cards }, index) => {
    const x = Math.round((stageWidth - totalWidth) / 2 + (index % across) * (sectionWidth + 56))
    const y = top + Math.floor(index / across) * (sectionHeight + 48)
    label.position = { x, y }
    label.size = { width: sectionWidth, height: labelHeight }
    cards.forEach((card, i) => {
      card.position = {
        x: x + (i % columns) * (width + 24),
        y: y + labelHeight + 20 + Math.floor(i / columns) * (height + 24),
      }
    })
  })
  return true
}

function gridParts(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
  columns?: number,
) {
  if (columns !== undefined) {
    return {
      headers: nodes.filter((node) => node.kind === 'text'),
      graphNodes: nodes.filter((node) => node.kind === 'shape'),
      columns,
    }
  }
  // 兼容整行 text 列头 + 多行 shape 数据。缺少明确行列关系时保留普通网格。
  const firstCard = nodes.findIndex((node) => node.kind === 'shape')
  if (
    !connectors.length &&
    firstCard >= 3 &&
    nodes.slice(firstCard).every((n) => n.kind === 'shape')
  ) {
    const count = nodes.length - firstCard
    const first = nodes[0]!
    const rest = nodes.slice(1, firstCard)
    const banner =
      first.size.width > 1.8 * Math.max(...rest.map((n) => n.size.width)) ||
      (typeof first.style.fontSize === 'number' &&
        first.style.fontSize >= 20 &&
        rest.every((n) => Number(n.style.fontSize ?? 14) < 20))
    const skip = banner || count % firstCard !== 0 ? 1 : 0
    const cols = firstCard - skip
    if (count >= cols * 2 && count % cols === 0) {
      return { headers: nodes.slice(0, skip), graphNodes: nodes.slice(skip), columns: cols }
    }
  }
  return { ...splitHeaderTexts(nodes, connectors), columns: undefined }
}

function layoutGrid(nodes: readonly MutableLayoutDraft[], topY: number, columns?: number): number {
  const cellW = Math.max(...nodes.map((n) => n.size.width))
  const cellH = Math.max(...nodes.map((n) => n.size.height))
  const gapX = 32
  const gapY = 28
  const cols =
    columns ??
    (nodes.length > 6
      ? compactColumns(nodes.length, cellW, cellH, gapX, gapY)
      : Math.ceil(Math.sqrt(nodes.length)))
  const rows = Math.ceil(nodes.length / cols)
  const finalW = cellW * cols + gapX * Math.max(0, cols - 1)
  const finalH = cellH * rows + gapY * Math.max(0, rows - 1)
  const stageW = Math.max(CANVAS_W, finalW + SAFE.left * 2)
  const stageH = Math.max(SAFE.bottom - topY, finalH + 40)
  const startX = Math.max(SAFE.left, Math.round((stageW - finalW) / 2))
  const startY = topY + Math.max(0, Math.round((stageH - finalH) / 2))

  nodes.forEach((node, idx) => {
    const col = idx % cols
    const row = Math.floor(idx / cols)
    node.position = {
      x: Math.round(startX + col * (cellW + gapX) + (cellW - node.size.width) / 2),
      y: Math.round(startY + row * (cellH + gapY) + (cellH - node.size.height) / 2),
    }
  })
  return stageW
}

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

function boxesOverlapWithPad(a: Box, b: Box, pad: number): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  )
}

function strictlyContains(outer: Box, inner: Box): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height &&
    (outer.width > inner.width || outer.height > inner.height)
  )
}

/** 把带标题的背景容器与内部内容分层，避免子卡覆盖容器标题。 */
function layoutContainerTitles(nodes: readonly MutableLayoutDraft[]): void {
  const candidates = nodes.filter(
    (node) =>
      node.kind === 'shape' &&
      node.shapeKind === 'rectangle' &&
      Boolean(node.text?.trim()) &&
      nodes.some((child) => child !== node && child.kind !== 'connector' && encloses(node, child)),
  )
  const directChildren = new Map<MutableLayoutDraft, MutableLayoutDraft[]>()
  for (const child of nodes) {
    if (child.kind === 'connector') continue
    const parent = candidates
      .filter((candidate) => containsChild(candidate, child))
      .sort((a, b) => a.size.width * a.size.height - b.size.width * b.size.height)[0]
    if (parent) directChildren.set(parent, [...(directChildren.get(parent) ?? []), child])
  }
  function shiftGroup(node: MutableLayoutDraft, dy: number) {
    node.position = { ...node.position, y: node.position.y + dy }
    for (const child of directChildren.get(node) ?? []) shiftGroup(child, dy)
  }
  // 先扩内层，再把同一容器内的内容一起下移，保留原来的行间距。
  const frames = [...directChildren.keys()].sort(
    (a, b) => a.size.width * a.size.height - b.size.width * b.size.height,
  )
  for (const frame of frames) {
    const fontSize = Number(frame.style.fontSize) || 14
    const contentTop = partitionContentTop(frame, frame.text ?? '', fontSize)
    const children = directChildren.get(frame)!
    const dy = contentTop - Math.min(...children.map((child) => child.position.y))
    if (dy > 0) for (const child of children) shiftGroup(child, dy)
    const contentBottom = Math.max(
      frame.position.y + frame.size.height,
      ...children.map((child) => child.position.y + child.size.height + 12),
    )
    frame.size = { ...frame.size, height: contentBottom - frame.position.y }
  }
}

/** 后续批次按最内层旧框归组，给标题腾出空间时保留组内间距和嵌套关系。 */
export function shiftForExistingTitles(
  drafts: readonly MutableLayoutDraft[],
  existing: readonly CanvasElement[],
  avoidOverlap: boolean,
) {
  const frames = existing
    .filter(
      (el): el is ShapeElement =>
        el.type === 'shape' && el.shapeKind === 'rectangle' && !el.sceneId && !!el.text.trim(),
    )
    .sort((a, b) => a.size.width * a.size.height - b.size.width * b.size.height)
  const groups = new Map<ShapeElement, MutableLayoutDraft[]>()
  for (const child of drafts) {
    if (!child.hasExplicitPosition || child.kind === 'connector') continue
    const frame = frames.find((el) => containsChild(el, child))
    if (!frame) continue
    const children = groups.get(frame) ?? []
    children.push(child)
    groups.set(frame, children)
  }
  const shifted = new Map<MutableLayoutDraft, string>()
  for (const [frame, children] of groups) {
    const font = frame.style.fontSize ?? 14
    const top = partitionContentTop(frame, frame.text, font)
    if (children.every((child) => child.position.y >= top)) continue
    // 原说明在侧边或下方时不强制腾出顶部，待全部子卡定位后统一复核净空。
    const title = partitionTitleBox(frame, frame.text, font, existing)
    if (title && title.side !== 'top') continue
    // 显式请求避让时，先排开原本就重叠的同组草稿，再为标题移动整组。
    if (avoidOverlap && hasAnyNodeOverlap(children, [])) resolveOverlaps(children, {})
    const dy = Math.max(0, top - Math.min(...children.map((child) => child.position.y)))
    for (const child of children) {
      child.position = { x: child.position.x, y: child.position.y + dy }
      shifted.set(child, frame.id)
    }
  }
  return shifted
}

function hasAnyNodeOverlap(
  nodes: readonly MutableLayoutDraft[],
  existingBoxes: readonly Box[],
): boolean {
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i]!
    const boxA: Box = { ...a.position, ...a.size }
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j]!
      const boxB: Box = { ...b.position, ...b.size }
      if (strictlyContains(boxA, boxB) || strictlyContains(boxB, boxA)) continue
      if (boxesOverlapWithPad(boxA, boxB, 0)) return true
    }
    for (const ex of existingBoxes) {
      if (boxesOverlapWithPad(boxA, ex, 0)) return true
    }
  }
  return false
}

/** 在已有内容下方沿左右边缘对齐，或移到右侧，优先使用较短分栏下的空白。 */
function gridOffset(
  nodes: readonly MutableLayoutDraft[],
  existing: readonly Box[],
  batchTop: number,
) {
  const left = Math.min(...existing.map((e) => e.x))
  const top = Math.min(...existing.map((e) => e.y))
  const right = Math.max(...existing.map((e) => e.x + e.width))
  const batchLeft = Math.min(...nodes.map((n) => n.position.x))
  const width = Math.max(...nodes.map((n) => n.position.x + n.size.width)) - batchLeft
  const height = Math.max(...nodes.map((n) => n.position.y + n.size.height)) - batchTop
  const gap = 40
  const below = (x: number) =>
    Math.max(
      ...existing
        .filter((e) => e.x + e.width + gap > x && e.x < x + width + gap)
        .map((e) => e.y + e.height + gap),
    )
  // 左对齐不会限制适应缩放时，保持从左到右的阅读顺序。
  let x = left
  let y = below(left)
  if (right - left > width && y + height - top > (right - left) / WORKSPACE_RATIO) {
    const rightY = below(right - width)
    if (rightY < y) {
      x = right - width
      y = rightY
    }
  }
  // 按 compactColumns 的工作区比例比较横向和纵向扩展。
  if ((right - left + gap + width) / WORKSPACE_RATIO < y + height - top) {
    return { dx: right + gap - batchLeft, dy: top - batchTop }
  }
  return { dx: x - batchLeft, dy: y - batchTop }
}

/** 批内与存量元素防重叠避让：画布支持四向自动扩张，推开非包含的重叠节点并保证零重叠 */
export function resolveOverlaps(
  drafts: readonly MutableLayoutDraft[],
  existingElements: Readonly<Record<string, CanvasElement>>,
  compactGrid = false,
): boolean {
  const nodes = drafts.filter((d) => d.kind !== 'connector')
  if (nodes.length === 0) return true

  const existing = Object.values(existingElements)
  const existingBoxes: Box[] = existing
    .filter((el) => el.type !== 'connector' && el.type !== 'scene')
    .map((el) => ({
      x: el.position.x,
      y: el.position.y,
      width: el.size.width,
      height: el.size.height,
    }))

  // 1. 先做批内两两去重（跳过刻意包含其他节点的容器背景框），定型批次内部几何
  for (let iter = 0; iter < 48; iter += 1) {
    let moved = false
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i]!
        const b = nodes[j]!
        const boxA: Box = { ...a.position, ...a.size }
        const boxB: Box = { ...b.position, ...b.size }
        if (strictlyContains(boxA, boxB) || strictlyContains(boxB, boxA)) continue
        if (!boxesOverlapWithPad(boxA, boxB, 0)) continue

        const overlapX =
          Math.min(boxA.x + boxA.width, boxB.x + boxB.width) - Math.max(boxA.x, boxB.x)
        const overlapY =
          Math.min(boxA.y + boxA.height, boxB.y + boxB.height) - Math.max(boxA.y, boxB.y)
        if (overlapX <= 0 || overlapY <= 0) continue

        if (overlapX < overlapY) {
          const shift = Math.ceil((overlapX + OVERLAP_GAP) / 2)
          const aLeft = boxA.x + boxA.width / 2 <= boxB.x + boxB.width / 2
          a.position = { x: a.position.x + (aLeft ? -shift : shift), y: a.position.y }
          b.position = { x: b.position.x + (aLeft ? shift : -shift), y: b.position.y }
        } else {
          const shift = Math.ceil((overlapY + OVERLAP_GAP) / 2)
          const aTop = boxA.y + boxA.height / 2 <= boxB.y + boxB.height / 2
          a.position = { x: a.position.x, y: a.position.y + (aTop ? -shift : shift) }
          b.position = { x: b.position.x, y: b.position.y + (aTop ? shift : -shift) }
        }
        moved = true
      }
    }
    if (!moved) break
  }

  // 2. 批次冲突时整批移到空白区。自动网格同时比较下方和右侧的适应比例。
  if (existingBoxes.length > 0) {
    const batchMinY = Math.min(...nodes.map((n) => n.position.y))
    const hitsExisting = nodes.some((n) =>
      existingBoxes.some(
        (ex) =>
          !(
            n.hasExplicitPosition &&
            strictlyContains(ex, { ...n.position, ...n.size }) &&
            existing.some(
              (child) =>
                child.type !== 'connector' &&
                child.type !== 'scene' &&
                strictlyContains(ex, { ...child.position, ...child.size }),
            )
          ) &&
          boxesOverlapWithPad(
            { x: n.position.x, y: n.position.y, width: n.size.width, height: n.size.height },
            ex,
            4,
          ),
      ),
    )
    if (hitsExisting) {
      const { dx, dy } = compactGrid
        ? gridOffset(nodes, existingBoxes, batchMinY)
        : {
            dx: 0,
            dy: Math.round(Math.max(...existingBoxes.map((e) => e.y + e.height)) + 40 - batchMinY),
          }
      for (const n of nodes) n.position = { x: n.position.x + dx, y: n.position.y + dy }
    }
  }

  // 3. 仅保证坐标取整并防止空画布意外漂移到负值边缘（绝不硬夹回 1200×800 导致节点反撞重叠）
  const minBatchX = Math.min(...nodes.map((n) => n.position.x))
  const minBatchY = Math.min(...nodes.map((n) => n.position.y))
  const shiftX = minBatchX < MARGIN && existingBoxes.length === 0 ? MARGIN - minBatchX : 0
  const shiftY = minBatchY < MARGIN && existingBoxes.length === 0 ? MARGIN - minBatchY : 0
  for (const node of nodes) {
    node.position = {
      x: Math.round(node.position.x + shiftX),
      y: Math.round(node.position.y + shiftY),
    }
  }

  return !hasAnyNodeOverlap(nodes, existingBoxes)
}

/** 统一入口：根据 layout / autoSize / avoidOverlap 为自由建图补全尺寸、坐标与防重叠（无限扩张画布零重叠） */
export function applyCreateElementsLayout(
  drafts: readonly MutableLayoutDraft[],
  options: {
    readonly layout: CreateElementsLayoutMode
    readonly columns?: number
    readonly autoSize: boolean
    readonly avoidOverlap: boolean
    readonly existingElements: Readonly<Record<string, CanvasElement>>
  },
): CreateElementsLayoutIssue | null {
  const nonConnectors = drafts.filter((d) => d.kind !== 'connector')
  const connectors = drafts.filter((d) => d.kind === 'connector')

  // 1. 自适应尺寸测算
  if (options.autoSize || options.layout !== 'none') {
    for (const node of nonConnectors) {
      if (node.kind === 'connector') continue
      node.size = measureAutoSize(
        node.kind,
        node.text ?? '',
        node.shapeKind,
        node.style,
        node.hasExplicitSize ? node.size : undefined,
      )
      if (node.kind === 'shape')
        node.size = fitCard(
          node.size,
          node.text ?? '',
          node.shapeKind === 'diamond',
          typeof node.style.fontSize === 'number' ? node.style.fontSize : 14,
        )
    }
  }

  // 2. 声明式图布局
  const compactGrid =
    options.layout === 'grid' && options.columns === undefined && !connectors.length
  const grouped = compactGrid && layoutSections(nonConnectors)
  if (isDomain(options.layout)) domainLayout(options.layout, drafts)
  else if (!grouped && options.layout !== 'none' && nonConnectors.length > 0) {
    const { headers, graphNodes, columns } =
      options.layout === 'grid'
        ? gridParts(nonConnectors, connectors, options.columns)
        : { ...splitHeaderTexts(nonConnectors, connectors), columns: undefined }
    const topY =
      headers.length > 0 ? 36 + headers.reduce((s, h) => s + h.size.height + 8, 0) + 12 : SAFE.top
    let stageW = CANVAS_W
    if (options.layout === 'layered-lr') {
      stageW = layoutLayered(graphNodes, connectors, 'lr', topY)
    } else if (options.layout === 'layered-tb') {
      stageW = layoutLayered(graphNodes, connectors, 'tb', topY)
    } else if (options.layout === 'radial') {
      layoutRadial(graphNodes, connectors, topY)
    } else if (options.layout === 'grid') {
      stageW = layoutGrid(graphNodes, topY, columns)
    }
    if (headers.length > 0) {
      placeHeaders(headers, stageW)
    }

    // 若极端拓扑仍存在批内重叠，退化为确定性舒展网格以保证零重叠
    if (hasAnyNodeOverlap(graphNodes, [])) {
      stageW = layoutGrid(graphNodes, topY)
      if (headers.length > 0) placeHeaders(headers, stageW)
    }
  }

  const existing = Object.values(options.existingElements)
  const duplicate = duplicatePartitionTitle([
    ...existing.filter((n) => !n.sceneId && (n.type === 'shape' || n.type === 'text')),
    ...drafts.flatMap((draft, draftIndex) =>
      draft.kind === 'connector'
        ? []
        : [
            {
              ...draft,
              type: draft.kind,
              shapeKind: draft.shapeKind ?? 'rectangle',
              draftIndex,
            },
          ],
    ),
  ])
  if (duplicate !== undefined)
    return {
      path: '/elements/' + duplicate + '/text',
      message: '分区底框与顶部文字标题重复，请只保留一个标题并保留说明。',
    }
  layoutContainerTitles(nonConnectors)

  // 3. 防重叠推开（自然向无限画布下方/外侧舒展，绝不硬夹反撞）
  if (options.avoidOverlap) {
    resolveOverlaps(drafts, options.existingElements, compactGrid)
  }

  return null
}
