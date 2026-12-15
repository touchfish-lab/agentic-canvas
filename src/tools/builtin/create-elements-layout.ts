/**
 * create_elements 自由建图护航引擎：
 * 1. 按文本与图形种类自动测算可读节点尺寸（autoSize）；
 * 2. 声明式图谱自动布局（layered-lr / layered-tb / radial / grid），让 AI 专注语义与视觉风格而不必手算像素坐标；
 * 3. 写入前批内与存量元素防重叠推开（avoidOverlap），保留刻意包裹子节点的背景容器框。
 */

import type { AnchorPosition, CanvasElement, ShapeKind } from '../../shared/element'

export type CreateElementsLayoutMode = 'none' | 'layered-lr' | 'layered-tb' | 'radial' | 'grid'

export const CREATE_ELEMENTS_LAYOUT_MODES: readonly CreateElementsLayoutMode[] = [
  'none',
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
const CANVAS_H = 800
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
    const usable = Math.max(40, width - 16)
    const lines = paragraphs.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil((visualEmWidth(line) * fontSize) / usable)),
      0,
    )
    height = clamp(Math.ceil(lines * fontSize * 1.45 + 14), 30, 200)
  } else {
    const baseW = clamp(Math.ceil(maxParagraphPx + 36), 124, 272)
    const usable = Math.max(40, baseW - 20)
    const lines = paragraphs.reduce(
      (sum, line) => sum + Math.max(1, Math.ceil((visualEmWidth(line) * fontSize) / usable)),
      0,
    )
    const baseH = clamp(Math.ceil(lines * fontSize * 1.42 + 22), 46, 156)

    if (shapeKind === 'diamond') {
      // 菱形内接矩形在上下 1/4 处宽度减半，需留足外扩比例避免文字贴边
      width = clamp(Math.ceil(baseW * 1.52), 148, 280)
      height = clamp(Math.ceil(baseH * 1.46), 82, 160)
    } else if (shapeKind === 'circle') {
      width = clamp(Math.ceil(baseW * 1.12), 112, 230)
      height = clamp(Math.ceil(baseH * 1.18), 64, 150)
    } else if (shapeKind === 'triangle' || shapeKind === 'star') {
      width = clamp(Math.ceil(baseW * 1.22), 124, 240)
      height = clamp(Math.ceil(baseH * 1.25), 72, 150)
    } else {
      width = baseW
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
    const from = conn.fromTempId
    const to = conn.toTempId
    if (from === undefined || to === undefined || from === to) continue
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
  // 如果全都是无连线文本，不拆出标题，直接一起参与布局
  if (graphNodes.length === 0) {
    return { headers: [], graphNodes: [...nonConnectors] }
  }
  return { headers, graphNodes }
}

function placeHeaders(headers: readonly MutableLayoutDraft[]): number {
  let cursorY = 30
  for (const header of headers) {
    const w = Math.min(CANVAS_W - 96, Math.max(header.size.width, 360))
    header.size = { width: w, height: header.size.height }
    header.position = { x: Math.round((CANVAS_W - w) / 2), y: cursorY }
    cursorY += header.size.height + 6
  }
  return headers.length > 0 ? cursorY + 12 : SAFE.top
}

function layoutLayered(
  nodes: readonly MutableLayoutDraft[],
  connectors: readonly MutableLayoutDraft[],
  direction: 'lr' | 'tb',
  topY: number,
): void {
  const layers = computeLayeredRanks(nodes, connectors)
  const availW = SAFE.right - SAFE.left
  const availH = SAFE.bottom - topY
  const hasEdgeLabels = connectors.some((c) => c.text !== undefined && c.text.trim() !== '')

  if (direction === 'lr') {
    // 超过 5 层的长链路自动采用 S 形蛇形折行（最多 2~3 行），释放画布纵深并为连线标签留足水平间距
    const maxColsPerRow = hasEdgeLabels ? 5 : 6
    if (layers.length > maxColsPerRow) {
      const rowBands = Math.ceil(layers.length / maxColsPerRow)
      const colsPerBand = Math.ceil(layers.length / rowBands)
      const bandGapY = hasEdgeLabels ? 72 : 54
      const bandH = Math.floor((availH - bandGapY * (rowBands - 1)) / rowBands)
      const rankPos = new Map<string, { band: number; col: number; reversed: boolean }>()

      for (let band = 0; band < rowBands; band += 1) {
        const slice = layers.slice(band * colsPerBand, (band + 1) * colsPerBand)
        const reversed = band % 2 === 1
        const visualLayers = reversed ? [...slice].reverse() : slice
        const bandTop = topY + band * (bandH + bandGapY)

        const rawColWidths = visualLayers.map((layer) =>
          Math.max(...layer.map((n) => n.size.width)),
        )
        const minGapX = hasEdgeLabels ? 64 : 40
        const minTotalGaps = minGapX * Math.max(0, visualLayers.length - 1)
        const maxWidthBudget = Math.max(200, availW - minTotalGaps)
        const sumRawW = rawColWidths.reduce((s, w) => s + w, 0)
        const scaleX = sumRawW > maxWidthBudget ? maxWidthBudget / sumRawW : 1
        const colWidths = rawColWidths.map((w) => Math.max(88, Math.floor(w * scaleX)))
        const sumScaledW = colWidths.reduce((s, w) => s + w, 0)
        const gapX =
          visualLayers.length <= 1
            ? 0
            : clamp(
                Math.floor((availW - sumScaledW) / (visualLayers.length - 1)),
                Math.min(
                  minGapX,
                  Math.max(20, Math.floor((availW - sumScaledW) / (visualLayers.length - 1))),
                ),
                110,
              )
        const totalW = sumScaledW + gapX * Math.max(0, visualLayers.length - 1)
        let cursorX = SAFE.left + Math.max(0, Math.floor((availW - totalW) / 2))

        visualLayers.forEach((layer, vCol) => {
          const colW = colWidths[vCol]!
          const sumH = layer.reduce((s, n) => s + n.size.height, 0)
          const baseGapY = 18
          const neededH = sumH + baseGapY * Math.max(0, layer.length - 1)
          const scaleY = neededH > bandH ? bandH / neededH : 1
          const effGapY = Math.max(10, Math.floor(baseGapY * scaleY))
          const heights = layer.map((n) => Math.max(34, Math.floor(n.size.height * scaleY)))
          const totalH =
            heights.reduce((s, h) => s + h, 0) + effGapY * Math.max(0, layer.length - 1)
          let cursorY = bandTop + Math.max(0, Math.floor((bandH - totalH) / 2))

          layer.forEach((node, rowIdx) => {
            const w = Math.min(colW, Math.max(88, Math.floor(node.size.width * scaleX)))
            const h = heights[rowIdx]!
            node.size = { width: w, height: h }
            node.position = { x: Math.round(cursorX + (colW - w) / 2), y: Math.round(cursorY) }
            rankPos.set(node.tempId, { band, col: vCol, reversed })
            cursorY += h + effGapY
          })
          cursorX += colW + gapX
        })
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
        } else if (to.position.x >= from.position.x + from.size.width * 0.5) {
          conn.fromAnchor ??= 'right'
          conn.toAnchor ??= 'left'
        } else if (from.position.x >= to.position.x + to.size.width * 0.5) {
          conn.fromAnchor ??= 'left'
          conn.toAnchor ??= 'right'
        }
      }
      return
    }

    const colWidths = layers.map((layer) => Math.max(...layer.map((n) => n.size.width)))
    const minGapX = hasEdgeLabels ? 64 : 36
    const minTotalGaps = minGapX * Math.max(0, layers.length - 1)
    const maxWidthBudget = Math.max(200, availW - minTotalGaps)
    const sumW = colWidths.reduce((s, w) => s + w, 0)
    const scaleX = sumW > maxWidthBudget ? maxWidthBudget / sumW : 1
    const scaledWidths = colWidths.map((w) => Math.max(88, Math.floor(w * scaleX)))
    const sumScaledW = scaledWidths.reduce((s, w) => s + w, 0)
    const effGapX =
      layers.length <= 1
        ? 0
        : clamp(Math.floor((availW - sumScaledW) / (layers.length - 1)), 24, 110)

    const totalW = sumScaledW + effGapX * Math.max(0, layers.length - 1)
    let cursorX = SAFE.left + Math.max(0, Math.floor((availW - totalW) / 2))

    layers.forEach((layer, colIdx) => {
      const colW = scaledWidths[colIdx]!
      const sumH = layer.reduce((s, n) => s + n.size.height, 0)
      const baseGapY = 20
      const neededH = sumH + baseGapY * Math.max(0, layer.length - 1)
      const scaleY = neededH > availH ? availH / neededH : 1
      const effGapY = Math.max(10, Math.floor(baseGapY * scaleY))

      const heights = layer.map((n) => Math.max(34, Math.floor(n.size.height * scaleY)))
      const totalH = heights.reduce((s, h) => s + h, 0) + effGapY * Math.max(0, layer.length - 1)
      let cursorY = topY + Math.max(0, Math.floor((availH - totalH) / 2))

      layer.forEach((node, rowIdx) => {
        const w = Math.min(colW, Math.max(88, Math.floor(node.size.width * scaleX)))
        const h = heights[rowIdx]!
        node.size = { width: w, height: h }
        node.position = { x: Math.round(cursorX + (colW - w) / 2), y: Math.round(cursorY) }
        cursorY += h + effGapY
      })
      cursorX += colW + effGapX
    })

    // 自动补齐前向连线的正交锚点
    const byId = new Map(nodes.map((n) => [n.tempId, n]))
    for (const conn of connectors) {
      if (conn.fromAnchor !== undefined && conn.toAnchor !== undefined) continue
      const from = byId.get(conn.fromTempId ?? '')
      const to = byId.get(conn.toTempId ?? '')
      if (from === undefined || to === undefined) continue
      if (to.position.x >= from.position.x + from.size.width * 0.5) {
        conn.fromAnchor ??= 'right'
        conn.toAnchor ??= 'left'
      } else if (from.position.x >= to.position.x + to.size.width * 0.5) {
        conn.fromAnchor ??= 'left'
        conn.toAnchor ??= 'right'
      }
    }
    return
  }

  // layered-tb
  const rowHeights = layers.map((layer) => Math.max(...layer.map((n) => n.size.height)))
  const sumH = rowHeights.reduce((s, h) => s + h, 0)
  const gapY =
    layers.length <= 1 ? 0 : clamp(Math.floor((availH - sumH) / (layers.length - 1)), 28, 76)
  const neededH = sumH + gapY * Math.max(0, layers.length - 1)
  const scaleY = neededH > availH ? availH / neededH : 1
  const effGapY = Math.max(18, Math.floor(gapY * scaleY))

  const scaledHeights = rowHeights.map((h) => Math.max(36, Math.floor(h * scaleY)))
  const totalH = scaledHeights.reduce((s, h) => s + h, 0) + effGapY * Math.max(0, layers.length - 1)
  let cursorY = topY + Math.max(0, Math.floor((availH - totalH) / 2))

  layers.forEach((layer, rowIdx) => {
    const rowH = scaledHeights[rowIdx]!
    const sumW = layer.reduce((s, n) => s + n.size.width, 0)
    const baseGapX = 24
    const neededW = sumW + baseGapX * Math.max(0, layer.length - 1)
    const scaleX = neededW > availW ? availW / neededW : 1
    const effGapX = Math.max(12, Math.floor(baseGapX * scaleX))

    const widths = layer.map((n) => Math.max(96, Math.floor(n.size.width * scaleX)))
    const totalW = widths.reduce((s, w) => s + w, 0) + effGapX * Math.max(0, layer.length - 1)
    let cursorX = SAFE.left + Math.max(0, Math.floor((availW - totalW) / 2))

    layer.forEach((node, colIdx) => {
      const w = widths[colIdx]!
      const h = Math.min(rowH, Math.max(36, Math.floor(node.size.height * scaleY)))
      node.size = { width: w, height: h }
      node.position = { x: Math.round(cursorX), y: Math.round(cursorY + (rowH - h) / 2) }
      cursorX += w + effGapX
    })
    cursorY += rowH + effGapY
  })

  const byId = new Map(nodes.map((n) => [n.tempId, n]))
  for (const conn of connectors) {
    if (conn.fromAnchor !== undefined && conn.toAnchor !== undefined) continue
    const from = byId.get(conn.fromTempId ?? '')
    const to = byId.get(conn.toTempId ?? '')
    if (from === undefined || to === undefined) continue
    if (to.position.y >= from.position.y + from.size.height * 0.5) {
      conn.fromAnchor ??= 'bottom'
      conn.toAnchor ??= 'top'
    } else if (from.position.y >= to.position.y + to.size.height * 0.5) {
      conn.fromAnchor ??= 'top'
      conn.toAnchor ??= 'bottom'
    }
  }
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
  while (queue.length > 0) {
    const cur = queue.shift()!
    const neighbors = [...out.get(cur.tempId)!, ...inc.get(cur.tempId)!]
    for (const nextId of neighbors) {
      if (visited.has(nextId)) continue
      const nextNode = byId.get(nextId)
      if (nextNode === undefined) continue
      visited.add(nextId)
      childrenOf.get(cur.tempId)!.push(nextNode)
      queue.push(nextNode)
    }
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
    const effBranchGap = Math.max(12, Math.floor(branchGap * scale))
    const effLeafGap = Math.max(4, Math.floor(leafGap * scale))

    const scaled = blocks.map((b) => {
      const leafHeights = b.leaves.map((l) => Math.max(30, Math.floor(l.size.height * scale)))
      const leafSum =
        leafHeights.reduce((s, h) => s + h, 0) + Math.max(0, leafHeights.length - 1) * effLeafGap
      const bH =
        b.leaves.length > 0
          ? Math.min(b.branch.size.height, Math.max(36, leafSum))
          : Math.max(34, Math.floor(b.branch.size.height * scale))
      return { ...b, leafHeights, bH, blockH: Math.max(bH, leafSum) }
    })

    const usedH =
      scaled.reduce((s, b) => s + b.blockH, 0) + Math.max(0, scaled.length - 1) * effBranchGap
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

  // 自动补齐平滑贝塞尔曲线与翼向锚点
  for (const conn of connectors) {
    const from = byId.get(conn.fromTempId ?? '')
    const to = byId.get(conn.toTempId ?? '')
    if (from === undefined || to === undefined) continue
    const toSide = sideOf.get(to.tempId)
    const fromSide = sideOf.get(from.tempId)
    if (conn.fromAnchor === undefined && conn.toAnchor === undefined) {
      if (from.tempId === root.tempId && toSide === 'left') {
        conn.fromAnchor = 'left'
        conn.toAnchor = 'right'
      } else if (from.tempId === root.tempId && toSide === 'right') {
        conn.fromAnchor = 'right'
        conn.toAnchor = 'left'
      } else if (fromSide === 'left' && toSide === 'left') {
        conn.fromAnchor = 'left'
        conn.toAnchor = 'right'
      } else if (fromSide === 'right' && toSide === 'right') {
        conn.fromAnchor = 'right'
        conn.toAnchor = 'left'
      }
    }
    if (conn.style.pathStyle === undefined) {
      conn.style.pathStyle = 'bezier'
    }
  }
}

function layoutGrid(nodes: readonly MutableLayoutDraft[], topY: number): void {
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  const rows = Math.ceil(nodes.length / cols)
  const availW = SAFE.right - SAFE.left
  const availH = SAFE.bottom - topY
  const cellW = Math.min(280, Math.max(...nodes.map((n) => n.size.width)))
  const cellH = Math.min(140, Math.max(...nodes.map((n) => n.size.height)))
  const gapX = cols <= 1 ? 0 : clamp(Math.floor((availW - cellW * cols) / (cols - 1)), 16, 48)
  const gapY = rows <= 1 ? 0 : clamp(Math.floor((availH - cellH * rows) / (rows - 1)), 16, 40)

  const totalW = cellW * cols + gapX * Math.max(0, cols - 1)
  const totalH = cellH * rows + gapY * Math.max(0, rows - 1)
  const scaleX = totalW > availW ? availW / totalW : 1
  const scaleY = totalH > availH ? availH / totalH : 1
  const effW = Math.max(96, Math.floor(cellW * scaleX))
  const effH = Math.max(36, Math.floor(cellH * scaleY))
  const effGapX = Math.max(12, Math.floor(gapX * scaleX))
  const effGapY = Math.max(12, Math.floor(gapY * scaleY))

  const finalW = effW * cols + effGapX * Math.max(0, cols - 1)
  const finalH = effH * rows + effGapY * Math.max(0, rows - 1)
  const startX = SAFE.left + Math.max(0, Math.floor((availW - finalW) / 2))
  const startY = topY + Math.max(0, Math.floor((availH - finalH) / 2))

  nodes.forEach((node, idx) => {
    const col = idx % cols
    const row = Math.floor(idx / cols)
    const w = Math.min(effW, node.size.width)
    const h = Math.min(effH, node.size.height)
    node.size = { width: w, height: h }
    node.position = {
      x: Math.round(startX + col * (effW + effGapX) + (effW - w) / 2),
      y: Math.round(startY + row * (effH + effGapY) + (effH - h) / 2),
    }
  })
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

/** 批内与存量元素防重叠避让：保留刻意作为分组底框包裹子节点的容器，推开非包含的重叠节点 */
export function resolveOverlaps(
  drafts: readonly MutableLayoutDraft[],
  existingElements: Readonly<Record<string, CanvasElement>>,
): void {
  const nodes = drafts.filter((d) => d.kind !== 'connector')
  if (nodes.length === 0) return

  const existingNodes = Object.values(existingElements).filter(
    (el) => el.type !== 'connector' && el.type !== 'scene',
  )

  // 1. 先做批内两两去重（跳过刻意包含其他节点的容器背景框），定型批次内部几何
  for (let iter = 0; iter < 24; iter += 1) {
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

  // 2. 若存量画布非空且定型后的批次与存量元素重叠，整体平移到存量下方或右侧空白区
  if (existingNodes.length > 0) {
    const batchMinX = Math.min(...nodes.map((n) => n.position.x))
    const batchMinY = Math.min(...nodes.map((n) => n.position.y))
    const batchMaxX = Math.max(...nodes.map((n) => n.position.x + n.size.width))
    const batchMaxY = Math.max(...nodes.map((n) => n.position.y + n.size.height))
    const batchW = batchMaxX - batchMinX
    const batchH = batchMaxY - batchMinY
    const hitsExisting = nodes.some((n) =>
      existingNodes.some((ex) =>
        boxesOverlapWithPad(
          { x: n.position.x, y: n.position.y, width: n.size.width, height: n.size.height },
          { x: ex.position.x, y: ex.position.y, width: ex.size.width, height: ex.size.height },
          4,
        ),
      ),
    )
    if (hitsExisting) {
      const exMaxY = Math.max(...existingNodes.map((e) => e.position.y + e.size.height))
      const exMaxX = Math.max(...existingNodes.map((e) => e.position.x + e.size.width))
      if (exMaxY + 28 + batchH <= CANVAS_H - MARGIN) {
        const dy = Math.round(exMaxY + 28 - batchMinY)
        for (const n of nodes) n.position = { x: n.position.x, y: n.position.y + dy }
      } else if (exMaxX + 28 + batchW <= CANVAS_W - MARGIN) {
        const dx = Math.round(exMaxX + 28 - batchMinX)
        for (const n of nodes) n.position = { x: n.position.x + dx, y: n.position.y }
      }
    }
  }

  // 3. 夹紧到安全边距内
  for (const node of nodes) {
    node.position = {
      x: Math.round(
        clamp(node.position.x, MARGIN, Math.max(MARGIN, CANVAS_W - MARGIN - node.size.width)),
      ),
      y: Math.round(
        clamp(node.position.y, MARGIN, Math.max(MARGIN, CANVAS_H - MARGIN - node.size.height)),
      ),
    }
  }
}

/** 统一入口：根据 layout / autoSize / avoidOverlap 为自由建图补全尺寸、坐标与防重叠 */
export function applyCreateElementsLayout(
  drafts: readonly MutableLayoutDraft[],
  options: {
    readonly layout: CreateElementsLayoutMode
    readonly autoSize: boolean
    readonly avoidOverlap: boolean
    readonly existingElements: Readonly<Record<string, CanvasElement>>
  },
): void {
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
    }
  }

  // 2. 声明式图布局
  if (options.layout !== 'none' && nonConnectors.length > 0) {
    const { headers, graphNodes } = splitHeaderTexts(nonConnectors, connectors)
    const topY = placeHeaders(headers)
    if (options.layout === 'layered-lr') {
      layoutLayered(graphNodes, connectors, 'lr', topY)
    } else if (options.layout === 'layered-tb') {
      layoutLayered(graphNodes, connectors, 'tb', topY)
    } else if (options.layout === 'radial') {
      layoutRadial(graphNodes, connectors, topY)
    } else if (options.layout === 'grid') {
      layoutGrid(graphNodes, topY)
    }
  }

  // 3. 防重叠推开
  if (options.avoidOverlap) {
    resolveOverlaps(drafts, options.existingElements)
  }
}
