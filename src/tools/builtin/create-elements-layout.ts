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
    const preferredGapX = hasEdgeLabels ? 64 : 36
    const packedCols = packAxisSpans(colWidths, availW, preferredGapX, 12, 88)
    const scaledWidths = packedCols.sizes
    const sumScaledW = scaledWidths.reduce((s, w) => s + w, 0)
    const effGapX =
      layers.length <= 1
        ? 0
        : Math.min(
            110,
            Math.max(packedCols.gap, Math.floor((availW - sumScaledW) / (layers.length - 1))),
          )

    const totalW = sumScaledW + effGapX * Math.max(0, layers.length - 1)
    let cursorX = SAFE.left + Math.max(0, Math.floor((availW - totalW) / 2))

    layers.forEach((layer, colIdx) => {
      const colW = scaledWidths[colIdx]!
      const packedH = packAxisSpans(
        layer.map((n) => n.size.height),
        availH,
        20,
        8,
        34,
      )
      const heights = packedH.sizes
      const effGapY = packedH.gap
      const totalH = heights.reduce((s, h) => s + h, 0) + effGapY * Math.max(0, layer.length - 1)
      let cursorY = topY + Math.max(0, Math.floor((availH - totalH) / 2))

      layer.forEach((node, rowIdx) => {
        const w = Math.min(colW, Math.max(Math.min(88, colW), Math.floor(node.size.width)))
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

  // layered-tb：使用确定性一维槽位压缩保证纵横双向均不越出安全区且零重叠
  const rowHeights = layers.map((layer) => Math.max(...layer.map((n) => n.size.height)))
  const packedRows = packAxisSpans(rowHeights, availH, 36, 10, 34)
  const scaledHeights = packedRows.sizes
  const sumScaledH = scaledHeights.reduce((s, h) => s + h, 0)
  const effGapY =
    layers.length <= 1
      ? 0
      : Math.min(
          76,
          Math.max(packedRows.gap, Math.floor((availH - sumScaledH) / (layers.length - 1))),
        )
  const totalH = sumScaledH + effGapY * Math.max(0, layers.length - 1)
  let cursorY = topY + Math.max(0, Math.floor((availH - totalH) / 2))

  layers.forEach((layer, rowIdx) => {
    const rowH = scaledHeights[rowIdx]!
    const packedW = packAxisSpans(
      layer.map((n) => n.size.width),
      availW,
      24,
      8,
      72,
    )
    const widths = packedW.sizes
    const effGapX = packedW.gap
    const totalW = widths.reduce((s, w) => s + w, 0) + effGapX * Math.max(0, layer.length - 1)
    let cursorX = SAFE.left + Math.max(0, Math.floor((availW - totalW) / 2))

    layer.forEach((node, colIdx) => {
      const w = widths[colIdx]!
      const h = Math.min(rowH, Math.max(Math.min(34, rowH), Math.floor(node.size.height)))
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

export interface CreateElementsLayoutIssue {
  readonly path: string
  readonly message: string
}

/**
 * 确定性一维槽位压缩：保证 sum(sizes) + gap * (n - 1) <= maxTotal 严格成立，
 * 避免硬编码 Math.max 下限在中大型图（14~50 节点）上撑破安全区造成截断反撞重叠。
 */
function packAxisSpans(
  naturalSizes: readonly number[],
  maxTotal: number,
  preferredGap: number,
  minPreferredGap: number,
  minPreferredSize: number,
): { readonly sizes: number[]; readonly gap: number } {
  const n = naturalSizes.length
  if (n === 0) return { sizes: [], gap: 0 }
  if (n === 1) {
    return {
      sizes: [Math.max(12, Math.min(naturalSizes[0]!, Math.floor(maxTotal)))],
      gap: 0,
    }
  }
  const sumNatural = naturalSizes.reduce((s, v) => s + v, 0)
  const needed = sumNatural + preferredGap * (n - 1)
  if (needed <= maxTotal) {
    return { sizes: naturalSizes.map((v) => Math.floor(v)), gap: preferredGap }
  }

  // 动态选择间距，确保每个元素至少保留合理空间
  let gap = Math.min(
    preferredGap,
    Math.max(minPreferredGap, Math.floor((maxTotal * 0.14) / (n - 1))),
  )
  const minSlotFloor = 12
  while (gap > 1 && maxTotal - gap * (n - 1) < n * minSlotFloor) {
    gap = Math.max(1, Math.floor(gap / 2))
  }
  if (maxTotal - gap * (n - 1) < n * 4) {
    gap = 1
  }

  const availForItems = Math.max(n * 4, Math.floor(maxTotal - gap * (n - 1)))
  const adaptiveMinSize = Math.min(minPreferredSize, Math.max(4, Math.floor(availForItems / n)))
  const scale = sumNatural > 0 ? availForItems / sumNatural : 1
  const sizes = naturalSizes.map((v) => Math.max(adaptiveMinSize, Math.floor(v * scale)))

  // 若因 adaptiveMinSize 下限导致总和仍超 availForItems，按超出比例从大到小精准回收
  let total = sizes.reduce((s, v) => s + v, 0)
  if (total > availForItems) {
    const hardCap = Math.max(4, Math.floor(availForItems / n))
    for (let i = 0; i < n; i += 1) {
      if (sizes[i]! > hardCap) {
        sizes[i] = hardCap
      }
    }
    total = sizes.reduce((s, v) => s + v, 0)
    // 极端情况下逐项微减 1px 直至严格 <= availForItems
    let cursor = n - 1
    while (total > availForItems && cursor >= 0) {
      if (sizes[cursor]! > 4) {
        sizes[cursor] = sizes[cursor]! - 1
        total -= 1
      }
      cursor -= 1
      if (cursor < 0 && total > availForItems) cursor = n - 1
    }
  }

  return { sizes, gap }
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
      } else if (to.position.x >= from.position.x + from.size.width * 0.5) {
        conn.fromAnchor = 'right'
        conn.toAnchor = 'left'
      } else if (from.position.x >= to.position.x + to.size.width * 0.5) {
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

function layoutGrid(nodes: readonly MutableLayoutDraft[], topY: number): void {
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  const rows = Math.ceil(nodes.length / cols)
  const availW = SAFE.right - SAFE.left
  const availH = SAFE.bottom - topY
  const cellW = Math.min(280, Math.max(...nodes.map((n) => n.size.width)))
  const cellH = Math.min(140, Math.max(...nodes.map((n) => n.size.height)))
  const packedW = packAxisSpans(Array<number>(cols).fill(cellW), availW, 24, 8, 64)
  const packedH = packAxisSpans(Array<number>(rows).fill(cellH), availH, 20, 8, 28)
  const effW = packedW.sizes[0] ?? cellW
  const effH = packedH.sizes[0] ?? cellH
  const effGapX =
    cols <= 1
      ? 0
      : Math.min(48, Math.max(packedW.gap, Math.floor((availW - effW * cols) / (cols - 1))))
  const effGapY =
    rows <= 1
      ? 0
      : Math.min(40, Math.max(packedH.gap, Math.floor((availH - effH * rows) / (rows - 1))))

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

function isBoxInsideSafe(box: Box): boolean {
  return (
    box.x >= MARGIN &&
    box.y >= MARGIN &&
    box.x + box.width <= CANVAS_W - MARGIN &&
    box.y + box.height <= CANVAS_H - MARGIN
  )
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

function findFreeSlotForBox(
  width: number,
  height: number,
  obstacles: readonly Box[],
  step = 16,
): { readonly x: number; readonly y: number } | null {
  const maxX = CANVAS_W - MARGIN - width
  const maxY = CANVAS_H - MARGIN - height
  if (maxX < MARGIN || maxY < MARGIN) return null

  const candidateYs: number[] = [MARGIN]
  const candidateXs: number[] = [MARGIN]
  for (const obs of obstacles) {
    const afterY = Math.ceil(obs.y + obs.height + 12)
    if (afterY >= MARGIN && afterY <= maxY) candidateYs.push(afterY)
    const beforeY = Math.floor(obs.y - height - 12)
    if (beforeY >= MARGIN && beforeY <= maxY) candidateYs.push(beforeY)
    const afterX = Math.ceil(obs.x + obs.width + 12)
    if (afterX >= MARGIN && afterX <= maxX) candidateXs.push(afterX)
    const beforeX = Math.floor(obs.x - width - 12)
    if (beforeX >= MARGIN && beforeX <= maxX) candidateXs.push(beforeX)
  }
  for (let y = MARGIN; y <= maxY; y += step) candidateYs.push(y)
  for (let x = MARGIN; x <= maxX; x += step) candidateXs.push(x)
  const uniqYs = [...new Set(candidateYs)].sort((a, b) => a - b)
  const uniqXs = [...new Set(candidateXs)].sort((a, b) => a - b)

  for (const y of uniqYs) {
    for (const x of uniqXs) {
      const candidate: Box = { x, y, width, height }
      if (!obstacles.some((obs) => boxesOverlapWithPad(candidate, obs, 4))) {
        return { x: Math.round(x), y: Math.round(y) }
      }
    }
  }
  return null
}

/** 批内与存量元素防重叠避让：保留刻意作为分组底框包裹子节点的容器，推开非包含的重叠节点并复检零重叠 */
export function resolveOverlaps(
  drafts: readonly MutableLayoutDraft[],
  existingElements: Readonly<Record<string, CanvasElement>>,
): boolean {
  const nodes = drafts.filter((d) => d.kind !== 'connector')
  if (nodes.length === 0) return true

  const existingBoxes: Box[] = Object.values(existingElements)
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

  // 2. 若存量画布非空且批次与存量冲突，尝试四向整批平移 + 空白区域扫描 + 逐节点找空位
  if (existingBoxes.length > 0) {
    const hitsExisting = nodes.some((n) =>
      existingBoxes.some((ex) =>
        boxesOverlapWithPad(
          { x: n.position.x, y: n.position.y, width: n.size.width, height: n.size.height },
          ex,
          4,
        ),
      ),
    )
    if (hitsExisting) {
      const batchMinX = Math.min(...nodes.map((n) => n.position.x))
      const batchMinY = Math.min(...nodes.map((n) => n.position.y))
      const batchMaxX = Math.max(...nodes.map((n) => n.position.x + n.size.width))
      const batchMaxY = Math.max(...nodes.map((n) => n.position.y + n.size.height))
      const batchW = batchMaxX - batchMinX
      const batchH = batchMaxY - batchMinY
      const exMinX = Math.min(...existingBoxes.map((e) => e.x))
      const exMinY = Math.min(...existingBoxes.map((e) => e.y))
      const exMaxX = Math.max(...existingBoxes.map((e) => e.x + e.width))
      const exMaxY = Math.max(...existingBoxes.map((e) => e.y + e.height))

      const tryBatchShift = (dx: number, dy: number): boolean => {
        const shifted = nodes.map((n) => ({
          x: Math.round(n.position.x + dx),
          y: Math.round(n.position.y + dy),
          width: n.size.width,
          height: n.size.height,
        }))
        if (!shifted.every((box) => isBoxInsideSafe(box))) return false
        if (shifted.some((box) => existingBoxes.some((ex) => boxesOverlapWithPad(box, ex, 4)))) {
          return false
        }
        nodes.forEach((n, idx) => {
          n.position = { x: shifted[idx]!.x, y: shifted[idx]!.y }
        })
        return true
      }

      const candidateOffsets: ReadonlyArray<readonly [number, number]> = [
        [0, exMaxY + 28 - batchMinY],
        [exMaxX + 28 - batchMinX, 0],
        [0, exMinY - 28 - batchH - batchMinY],
        [exMinX - 28 - batchW - batchMinX, 0],
      ]
      let placed = false
      for (const [dx, dy] of candidateOffsets) {
        if (tryBatchShift(dx, dy)) {
          placed = true
          break
        }
      }
      if (!placed) {
        const wholeSlot = findFreeSlotForBox(batchW, batchH, existingBoxes, 24)
        if (wholeSlot !== null) {
          placed = tryBatchShift(wholeSlot.x - batchMinX, wholeSlot.y - batchMinY)
        }
      }
      if (!placed) {
        // 整批找不到连续空地时，逐节点在存量空隙中搜寻不重叠槽位
        const occupied: Box[] = [...existingBoxes]
        const planned: Array<{ readonly x: number; readonly y: number }> = []
        let allPlaced = true
        for (const node of nodes) {
          const slot = findFreeSlotForBox(node.size.width, node.size.height, occupied, 16)
          if (slot === null) {
            allPlaced = false
            break
          }
          planned.push(slot)
          occupied.push({
            x: slot.x,
            y: slot.y,
            width: node.size.width,
            height: node.size.height,
          })
        }
        if (allPlaced) {
          nodes.forEach((n, idx) => {
            n.position = planned[idx]!
          })
        }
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

  // 4. 夹紧后复检：若因夹紧产生新冲突，再做一次逐节点空位重排并最终校验
  if (
    !nodes.every((n) => isBoxInsideSafe({ ...n.position, ...n.size })) ||
    hasAnyNodeOverlap(nodes, existingBoxes)
  ) {
    const occupied: Box[] = [...existingBoxes]
    const planned: Array<{ readonly x: number; readonly y: number }> = []
    let allPlaced = true
    for (const node of nodes) {
      const slot = findFreeSlotForBox(node.size.width, node.size.height, occupied, 16)
      if (slot === null) {
        allPlaced = false
        break
      }
      planned.push(slot)
      occupied.push({
        x: slot.x,
        y: slot.y,
        width: node.size.width,
        height: node.size.height,
      })
    }
    if (allPlaced) {
      nodes.forEach((n, idx) => {
        n.position = planned[idx]!
      })
    }
  }

  return (
    nodes.every((n) => isBoxInsideSafe({ ...n.position, ...n.size })) &&
    !hasAnyNodeOverlap(nodes, existingBoxes)
  )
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
): CreateElementsLayoutIssue | null {
  const nonConnectors = drafts.filter((d) => d.kind !== 'connector')
  const connectors = drafts.filter((d) => d.kind === 'connector')
  const maxSafeW = CANVAS_W - MARGIN * 2
  const maxSafeH = CANVAS_H - MARGIN * 2

  // 0. 显式尺寸超画布安全区时直接返回错误（防止 avoidOverlap/autoSize 写入越界元素）
  if (options.avoidOverlap || options.layout !== 'none') {
    for (let i = 0; i < drafts.length; i += 1) {
      const draft = drafts[i]!
      if (draft.kind === 'connector') continue
      if (draft.hasExplicitSize && (draft.size.width > maxSafeW || draft.size.height > maxSafeH)) {
        return {
          path: `/elements/${i}/size`,
          message: `元素 '${draft.tempId}' 尺寸（${draft.size.width}×${draft.size.height}）超出安全画布区（${maxSafeW}×${maxSafeH}），无法在安全区内避让排布`,
        }
      }
    }
  }

  // 1. 自适应尺寸测算
  if (options.autoSize || options.layout !== 'none') {
    for (const node of nonConnectors) {
      if (node.kind === 'connector') continue
      const measured = measureAutoSize(
        node.kind,
        node.text ?? '',
        node.shapeKind,
        node.style,
        node.hasExplicitSize ? node.size : undefined,
      )
      node.size = {
        width: Math.min(maxSafeW, measured.width),
        height: Math.min(maxSafeH, measured.height),
      }
    }
  }

  // 2. 声明式图布局
  let topY = SAFE.top
  if (options.layout !== 'none' && nonConnectors.length > 0) {
    const { headers, graphNodes } = splitHeaderTexts(nonConnectors, connectors)
    topY = placeHeaders(headers)
    if (options.layout === 'layered-lr') {
      layoutLayered(graphNodes, connectors, 'lr', topY)
    } else if (options.layout === 'layered-tb') {
      layoutLayered(graphNodes, connectors, 'tb', topY)
    } else if (options.layout === 'radial') {
      layoutRadial(graphNodes, connectors, topY)
    } else if (options.layout === 'grid') {
      layoutGrid(graphNodes, topY)
    }

    // 若超大规模声明式布局仍存在批内重叠，退化为确定性网格以保证零重叠
    if (hasAnyNodeOverlap(graphNodes, [])) {
      layoutGrid(graphNodes, topY)
    }
  }

  // 3. 防重叠推开与安全区复检
  if (options.avoidOverlap) {
    const ok = resolveOverlaps(drafts, options.existingElements)
    if (!ok) {
      return {
        path: '/elements',
        message:
          '当前画布安全区剩余空间不足，无法在不重叠且不越界的前提下放置全部元素；请清空/移动现有元素或缩减本批节点规模',
      }
    }
  } else if (options.autoSize) {
    // 仅开启 autoSize 时也要把撑大后的节点夹回安全区内，避免右下角越出 1200×800
    for (const node of nonConnectors) {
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

  return null
}
