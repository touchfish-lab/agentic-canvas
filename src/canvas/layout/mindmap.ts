import { layoutBranchDiagram } from './branchDiagrams'
/**
 * mindmap: 通用多层级思维导图确定性布局引擎。
 *
 * 特性：
 * - 支持 balanced（左右双翼放射，默认）与 right（向右展开层级树）两种版式；
 * - 支持最多 3 级递归 children 节点，或平铺 label + detail 自动撑宽卡片；
 * - 使用柔和协调的现代色板与平滑三次贝塞尔连线（pathStyle: 'bezier'），无无关参数卡；
 * - 所有元素严格落在 1200×800 安全区内，零重叠、字号可读。
 */

import type {
  AnchorPosition,
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  TextElement,
} from '../../shared/element'
import { computeConnectorEndpoints } from '../../shared/geometry'
import { createId } from '../../shared/id'
import type { MindmapNode, MindmapSpec, SceneLayout } from './types'

const CANVAS_WIDTH = 1200
const CANVAS_HEIGHT = 800
const SAFE_X = 30

/**
 * 思维导图视觉层级（自适应浅色/深色 8 套主题）：
 * - 中心主题：深石板锚点（#1e293b + 亮白字 #f8fafc + 柔和描边 #475569），在浅色/深色画布下均具备强焦点对比
 * - 一级/二级/三级分支卡：不硬编码浅底深墨色，自动继承画布主题的 shapeDefaultFill / shapeDefaultStroke / textColor，
 *   通过边框粗细（1.5 / 1.1 / 1.0）、圆角（10 / 7）与字重（600 / 400）区分层级
 * - 树连线：不硬编码浅灰，自动跟随主题连线色（canvasTheme.connectorStroke）
 */
const MINDMAP_THEME = {
  rootFill: '#1e293b',
  rootStroke: '#475569',
  rootText: '#f8fafc',
} as const

function id(prefix: string): string {
  return createId(`scene-${prefix}`)
}

function textEl(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: TextElement['style'],
): TextElement {
  return {
    id: id('text'),
    type: 'text',
    position: { x: Math.round(x), y: Math.round(y) },
    size: { width: Math.round(width), height: Math.round(height) },
    text: content,
    style,
  }
}

function shapeEl(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: ShapeElement['style'],
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: Math.round(x), y: Math.round(y) },
    size: { width: Math.round(width), height: Math.round(height) },
    text: content,
    style,
  }
}

function bezierConnector(
  from: CanvasElement,
  to: CanvasElement,
  fromAnchor: AnchorPosition,
  toAnchor: AnchorPosition,
  stroke: string | undefined,
  strokeWidth: number,
): ConnectorElement {
  const endpoints = computeConnectorEndpoints(from, to, fromAnchor, toAnchor)
  return {
    id: id('connector'),
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    fromAnchor,
    toAnchor,
    position: {
      x: Math.round(Math.min(endpoints.from.x, endpoints.to.x)),
      y: Math.round(Math.min(endpoints.from.y, endpoints.to.y)),
    },
    size: {
      width: Math.max(1, Math.round(Math.abs(endpoints.to.x - endpoints.from.x))),
      height: Math.max(1, Math.round(Math.abs(endpoints.to.y - endpoints.from.y))),
    },
    text: '',
    style: {
      ...(stroke !== undefined ? { stroke } : {}),
      strokeWidth,
      arrowEnd: false,
      pathStyle: 'bezier',
    },
  }
}

/** 估算文本视觉宽度（以字符 em 计，中文按 1.0，ASCII 按 0.56） */
function visualEmWidth(text: string): number {
  let total = 0
  for (const ch of text) {
    total += ch.charCodeAt(0) > 255 ? 1.02 : 0.56
  }
  return total
}

/** 估算多行文本在给定宽度与字号下需要的渲染行数 */
function estimateLines(text: string, boxWidth: number, fontSize: number): number {
  const usableWidth = Math.max(40, boxWidth - 18)
  const paragraphs = text.split(/\r?\n/)
  let lines = 0
  for (const paragraph of paragraphs) {
    if (paragraph.trim() === '') {
      lines += 1
      continue
    }
    const ems = visualEmWidth(paragraph)
    lines += Math.max(1, Math.ceil((ems * fontSize) / usableWidth))
  }
  return Math.max(1, lines)
}

/** 结合估算行数给出舒适节点高度 */
function measureBoxHeight(
  text: string,
  boxWidth: number,
  fontSize: number,
  minHeight: number,
): number {
  const lines = estimateLines(text, boxWidth, fontSize)
  const needed = Math.ceil(lines * fontSize * 1.42 + 16)
  return Math.max(minHeight, needed)
}

function formatNodeText(node: MindmapNode, includeChildrenInline = false): string {
  const parts: string[] = [node.label]
  if (node.detail !== undefined && node.detail !== '') {
    parts.push(node.detail)
  }
  if (includeChildrenInline && node.children !== undefined && node.children.length > 0) {
    const inline = node.children
      .map((child) => (child.detail ? `${child.label}（${child.detail}）` : child.label))
      .join(' · ')
    parts.push(inline)
  }
  return parts.join('\n')
}

function maxBranchDepth(nodes: readonly MindmapNode[]): number {
  let best = 1
  for (const node of nodes) {
    if (node.children !== undefined && node.children.length > 0) {
      best = Math.max(best, 1 + maxBranchDepth(node.children))
    }
  }
  return best
}

interface BranchEntry {
  readonly branch: MindmapNode
  readonly weight: number
}

function branchLeafWeight(branch: MindmapNode): number {
  if (branch.children === undefined || branch.children.length === 0) return 1.35
  return branch.children.reduce((sum, child) => {
    const grandCount = child.children?.length ?? 0
    return sum + Math.max(1, grandCount)
  }, 0)
}

/** 将分支均衡分配到右翼和左翼，按子树权重尽量对称 */
function partitionBalancedWings(entries: readonly BranchEntry[]): {
  readonly right: BranchEntry[]
  readonly left: BranchEntry[]
} {
  const right: BranchEntry[] = []
  const left: BranchEntry[] = []
  let rightWeight = 0
  let leftWeight = 0
  // 先给右翼，再按轻重交替，保证自然顺时针视觉平衡
  for (const entry of entries) {
    if (rightWeight <= leftWeight) {
      right.push(entry)
      rightWeight += entry.weight
    } else {
      left.push(entry)
      leftWeight += entry.weight
    }
  }
  return { right, left }
}

interface WingMetrics {
  readonly hasChildren: boolean
  readonly l1X: number
  readonly l1Width: number
  readonly l2X: number
  readonly l2Width: number
}

/** 在指定单侧翼区内排版一级分支及其二级子节点，保证严格不重叠且落在纵向安全区 */
function layoutWing(
  side: 'left' | 'right',
  entries: readonly BranchEntry[],
  root: ShapeElement,
  metrics: WingMetrics,
  graphTop: number,
  graphHeight: number,
  elements: CanvasElement[],
): void {
  if (entries.length === 0) return

  // 先为每个分支计算自然高度（含二级子节点堆叠高度），并保持明显的组间呼吸距离
  const leafGapBase = 6
  const branchGapBase = entries.length >= 4 ? 20 : 26

  interface MeasuredBranch {
    readonly entry: BranchEntry
    readonly l1Text: string
    readonly l1Height: number
    readonly children: readonly {
      readonly node: MindmapNode
      readonly text: string
      readonly height: number
    }[]
    readonly blockHeight: number
  }

  const measured: MeasuredBranch[] = entries.map((entry) => {
    const rawChildren = entry.branch.children ?? []
    if (rawChildren.length === 0) {
      const text = formatNodeText(entry.branch)
      const width = metrics.hasChildren ? metrics.l1Width : metrics.l1Width
      const height = measureBoxHeight(text, width, 13.5, 44)
      return {
        entry,
        l1Text: text,
        l1Height: height,
        children: [],
        blockHeight: height,
      }
    }

    const childMetrics = rawChildren.map((child) => {
      // 双翼模式下若存在三级节点，将其精炼折入二级卡正文中避免横向越界
      const text = formatNodeText(child, true)
      const height = measureBoxHeight(text, metrics.l2Width, 12, 34)
      return { node: child, text, height }
    })
    const l1Text = formatNodeText(entry.branch)
    const l1Height = measureBoxHeight(l1Text, metrics.l1Width, 13.5, 44)
    const childrenTotal =
      childMetrics.reduce((sum, item) => sum + item.height, 0) +
      Math.max(0, childMetrics.length - 1) * leafGapBase
    return {
      entry,
      l1Text,
      l1Height,
      children: childMetrics,
      blockHeight: Math.max(l1Height, childrenTotal),
    }
  })

  const totalNatural =
    measured.reduce((sum, item) => sum + item.blockHeight, 0) +
    Math.max(0, measured.length - 1) * branchGapBase

  // 若画幅已自动扩张或自然高度未超出，完全保留舒适节点高度；仅在超出目标高度时温和收敛
  const scale = totalNatural > graphHeight ? graphHeight / totalNatural : 1
  const branchGap = Math.max(16, Math.floor(branchGapBase * scale))
  const leafGap = Math.max(4, Math.floor(leafGapBase * scale))

  const scaledBlocks = measured.map((item) => {
    if (item.children.length === 0) {
      const h = Math.max(32, Math.floor(item.l1Height * scale))
      return { ...item, l1Height: h, blockHeight: h }
    }
    const children = item.children.map((child) => ({
      ...child,
      height: Math.max(26, Math.floor(child.height * scale)),
    }))
    const childrenTotal =
      children.reduce((sum, child) => sum + child.height, 0) +
      Math.max(0, children.length - 1) * leafGap
    // 一级分支享有整组子节点高度区间，无需随叶子数量一起压扁，避免多行副标题上下贴边或缩字
    const l1Height = Math.min(item.l1Height, childrenTotal)
    return {
      ...item,
      l1Height,
      children,
      blockHeight: Math.max(l1Height, childrenTotal),
    }
  })

  // 二次安全压紧（保证总高度严格 <= graphHeight，杜绝 6×6 等高密度 right 版式越出 y>800）
  let usedHeight =
    scaledBlocks.reduce((sum, item) => sum + item.blockHeight, 0) +
    Math.max(0, scaledBlocks.length - 1) * branchGap
  let effectiveBranchGap = branchGap
  let effectiveLeafGap = leafGap
  if (usedHeight > graphHeight) {
    const totalLeafSlots = scaledBlocks.reduce(
      (sum, item) => sum + Math.max(1, item.children.length),
      0,
    )
    const branchCount = scaledBlocks.length
    const totalLeafGaps = scaledBlocks.reduce(
      (sum, item) => sum + Math.max(0, item.children.length - 1),
      0,
    )
    // 优先保证卡片至少留出可读高度，按总槽位数动态收紧组间距与叶间距
    const gapProfiles: ReadonlyArray<readonly [number, number]> = [
      [12, 4],
      [8, 3],
      [4, 2],
      [2, 1],
    ]
    effectiveBranchGap = 2
    effectiveLeafGap = 1
    for (const [bGap, lGap] of gapProfiles) {
      const candidateFixedGaps = Math.max(0, branchCount - 1) * bGap + totalLeafGaps * lGap
      if (graphHeight - candidateFixedGaps >= totalLeafSlots * 14) {
        effectiveBranchGap = bGap
        effectiveLeafGap = lGap
        break
      }
    }
    const fixedGaps =
      Math.max(0, branchCount - 1) * effectiveBranchGap + totalLeafGaps * effectiveLeafGap
    const maxPerSlot = Math.max(
      10,
      Math.floor((graphHeight - fixedGaps) / Math.max(1, totalLeafSlots)),
    )
    for (let i = 0; i < scaledBlocks.length; i += 1) {
      const block = scaledBlocks[i]!
      if (block.children.length === 0) {
        const clamped = Math.min(block.l1Height, maxPerSlot)
        scaledBlocks[i] = { ...block, l1Height: clamped, blockHeight: clamped }
      } else {
        const clampedChildren = block.children.map((child) => ({
          ...child,
          height: Math.min(child.height, maxPerSlot),
        }))
        const childSum =
          clampedChildren.reduce((sum, c) => sum + c.height, 0) +
          Math.max(0, clampedChildren.length - 1) * effectiveLeafGap
        const clampedL1 = Math.min(block.l1Height, childSum)
        scaledBlocks[i] = {
          ...block,
          l1Height: clampedL1,
          children: clampedChildren,
          blockHeight: Math.max(clampedL1, childSum),
        }
      }
    }
    usedHeight =
      scaledBlocks.reduce((sum, item) => sum + item.blockHeight, 0) +
      Math.max(0, scaledBlocks.length - 1) * effectiveBranchGap
  }

  let cursorY = graphTop + Math.max(0, (graphHeight - usedHeight) / 2)

  for (const block of scaledBlocks) {
    const l1Y = cursorY + (block.blockHeight - block.l1Height) / 2
    const isFlatWide = block.children.length === 0 && !metrics.hasChildren
    const l1El = shapeEl(metrics.l1X, l1Y, metrics.l1Width, block.l1Height, block.l1Text, {
      strokeWidth: 1.5,
      borderRadius: 10,
      fontSize: 13.5,
      fontWeight: 600,
      textAlign: isFlatWide ? 'left' : 'center',
    })
    elements.push(l1El)
    elements.push(
      bezierConnector(
        root,
        l1El,
        side === 'right' ? 'right' : 'left',
        side === 'right' ? 'left' : 'right',
        undefined,
        1.6,
      ),
    )

    if (block.children.length > 0) {
      const childSum =
        block.children.reduce((sum, child) => sum + child.height, 0) +
        Math.max(0, block.children.length - 1) * effectiveLeafGap
      let childY = cursorY + (block.blockHeight - childSum) / 2
      for (const child of block.children) {
        const childEl = shapeEl(metrics.l2X, childY, metrics.l2Width, child.height, child.text, {
          strokeWidth: 1,
          borderRadius: 7,
          fontSize: 11.5,
          fontWeight: 400,
          textAlign: 'left',
        })
        elements.push(childEl)
        elements.push(
          bezierConnector(
            l1El,
            childEl,
            side === 'right' ? 'right' : 'left',
            side === 'right' ? 'left' : 'right',
            undefined,
            1.2,
          ),
        )
        childY += child.height + effectiveLeafGap
      }
    }

    cursorY += block.blockHeight + effectiveBranchGap
  }
}

/** 向右展开模式（支持 1~3 级完整树状列展开） */
function layoutRightTree(
  entries: readonly BranchEntry[],
  root: ShapeElement,
  graphTop: number,
  graphHeight: number,
  depth: number,
  elements: CanvasElement[],
): void {
  const rootRight = root.position.x + root.size.width
  const colGap = depth >= 3 ? 34 : 46

  const l1X = rootRight + colGap
  const l1Width = depth === 1 ? 420 : depth === 2 ? 210 : 172
  const l2X = l1X + l1Width + colGap
  const l2Width = depth === 2 ? CANVAS_WIDTH - SAFE_X - l2X : 230
  const l3X = l2X + l2Width + colGap
  const l3Width = Math.max(180, CANVAS_WIDTH - SAFE_X - l3X)

  if (depth <= 2) {
    layoutWing(
      'right',
      entries,
      root,
      {
        hasChildren: depth === 2,
        l1X,
        l1Width,
        l2X,
        l2Width,
      },
      graphTop,
      graphHeight,
      elements,
    )
    return
  }

  // 3 级向右展开：按叶子总数等比分配纵向空间，确保零重叠
  const leafGap = 6
  const branchGap = 14
  interface L2Block {
    readonly node: MindmapNode
    readonly text: string
    readonly l2Height: number
    readonly l3Items: readonly { readonly text: string; readonly height: number }[]
    readonly height: number
  }
  interface L1Block {
    readonly entry: BranchEntry
    readonly l1Text: string
    readonly l1Height: number
    readonly l2Blocks: readonly L2Block[]
    readonly height: number
  }

  const blocks: L1Block[] = entries.map((entry) => {
    const l1Text = formatNodeText(entry.branch)
    const l1Height = measureBoxHeight(l1Text, l1Width, 14, 40)
    const l2Raw = entry.branch.children ?? []
    if (l2Raw.length === 0) {
      return { entry, l1Text, l1Height, l2Blocks: [], height: l1Height }
    }
    const l2Blocks: L2Block[] = l2Raw.map((l2) => {
      const l2Text = formatNodeText(l2)
      const l2Height = measureBoxHeight(l2Text, l2Width, 13, 34)
      const l3Raw = l2.children ?? []
      if (l3Raw.length === 0) {
        return { node: l2, text: l2Text, l2Height, l3Items: [], height: l2Height }
      }
      const l3Items = l3Raw.map((l3) => {
        const l3Text = formatNodeText(l3)
        return { text: l3Text, height: measureBoxHeight(l3Text, l3Width, 12, 28) }
      })
      const l3Sum =
        l3Items.reduce((sum, item) => sum + item.height, 0) +
        Math.max(0, l3Items.length - 1) * leafGap
      return {
        node: l2,
        text: l2Text,
        l2Height: Math.min(l2Height, l3Sum),
        l3Items,
        height: Math.max(l2Height, l3Sum),
      }
    })
    const l2Sum =
      l2Blocks.reduce((sum, b) => sum + b.height, 0) + Math.max(0, l2Blocks.length - 1) * leafGap
    return {
      entry,
      l1Text,
      l1Height: Math.min(l1Height, l2Sum),
      l2Blocks,
      height: Math.max(l1Height, l2Sum),
    }
  })

  const totalNatural =
    blocks.reduce((sum, b) => sum + b.height, 0) + Math.max(0, blocks.length - 1) * branchGap
  const scale = totalNatural > graphHeight ? graphHeight / totalNatural : 1
  let effBranchGap = Math.max(6, Math.floor(branchGap * scale))
  let effLeafGap = Math.max(4, Math.floor(leafGap * scale))

  let scaled = blocks.map((b) => {
    if (b.l2Blocks.length === 0) {
      const h = Math.max(26, Math.floor(b.l1Height * scale))
      return { ...b, l1Height: h, height: h }
    }
    const l2Blocks = b.l2Blocks.map((l2) => {
      if (l2.l3Items.length === 0) {
        const h = Math.max(24, Math.floor(l2.l2Height * scale))
        return { ...l2, l2Height: h, height: h }
      }
      const l3Items = l2.l3Items.map((l3) => ({
        ...l3,
        height: Math.max(22, Math.floor(l3.height * scale)),
      }))
      const l3Sum =
        l3Items.reduce((sum, i) => sum + i.height, 0) + Math.max(0, l3Items.length - 1) * effLeafGap
      const l2H = Math.min(Math.max(24, Math.floor(l2.l2Height * scale)), l3Sum)
      return { ...l2, l2Height: l2H, l3Items, height: Math.max(l2H, l3Sum) }
    })
    const l2Sum =
      l2Blocks.reduce((sum, i) => sum + i.height, 0) + Math.max(0, l2Blocks.length - 1) * effLeafGap
    const l1H = Math.min(Math.max(26, Math.floor(b.l1Height * scale)), l2Sum)
    return { ...b, l1Height: l1H, l2Blocks, height: Math.max(l1H, l2Sum) }
  })

  let usedHeight =
    scaled.reduce((sum, b) => sum + b.height, 0) + Math.max(0, scaled.length - 1) * effBranchGap
  if (usedHeight > graphHeight) {
    const leafCount = scaled.reduce(
      (sum, b) =>
        sum +
        (b.l2Blocks.length === 0
          ? 1
          : b.l2Blocks.reduce((s, l2) => s + Math.max(1, l2.l3Items.length), 0)),
      0,
    )
    const l2Gaps = scaled.reduce(
      (sum, b) =>
        sum +
        Math.max(0, b.l2Blocks.length - 1) +
        b.l2Blocks.reduce((s, l2) => s + Math.max(0, l2.l3Items.length - 1), 0),
      0,
    )
    effBranchGap =
      graphHeight - Math.max(0, scaled.length - 1) * 4 - l2Gaps * 3 >= leafCount * 14 ? 4 : 2
    effLeafGap = effBranchGap === 4 ? 3 : 1
    const gapTotal = Math.max(0, scaled.length - 1) * effBranchGap + l2Gaps * effLeafGap
    const slotH = Math.max(10, Math.floor((graphHeight - gapTotal) / Math.max(1, leafCount)))
    scaled = scaled.map((b) => {
      if (b.l2Blocks.length === 0) {
        const h = Math.min(b.l1Height, slotH)
        return { ...b, l1Height: h, height: h }
      }
      const l2Blocks = b.l2Blocks.map((l2) => {
        if (l2.l3Items.length === 0) {
          const h = Math.min(l2.l2Height, slotH)
          return { ...l2, l2Height: h, height: h }
        }
        const l3Items = l2.l3Items.map((l3) => ({ ...l3, height: Math.min(l3.height, slotH) }))
        const l3Sum =
          l3Items.reduce((sum, i) => sum + i.height, 0) +
          Math.max(0, l3Items.length - 1) * effLeafGap
        const l2H = Math.min(l2.l2Height, l3Sum)
        return { ...l2, l2Height: l2H, l3Items, height: Math.max(l2H, l3Sum) }
      })
      const l2Sum =
        l2Blocks.reduce((sum, i) => sum + i.height, 0) +
        Math.max(0, l2Blocks.length - 1) * effLeafGap
      const l1H = Math.min(b.l1Height, l2Sum)
      return { ...b, l1Height: l1H, l2Blocks, height: Math.max(l1H, l2Sum) }
    })
    usedHeight =
      scaled.reduce((sum, b) => sum + b.height, 0) + Math.max(0, scaled.length - 1) * effBranchGap
  }
  let cursorY = graphTop + Math.max(0, (graphHeight - usedHeight) / 2)

  for (const b of scaled) {
    const l1Y = cursorY + (b.height - b.l1Height) / 2
    const l1El = shapeEl(l1X, l1Y, l1Width, b.l1Height, b.l1Text, {
      strokeWidth: 1.5,
      borderRadius: 10,
      fontSize: 13.5,
      fontWeight: 600,
      textAlign: 'center',
    })
    elements.push(l1El)
    elements.push(bezierConnector(root, l1El, 'right', 'left', undefined, 1.6))

    let l2CursorY = cursorY
    for (const l2 of b.l2Blocks) {
      const l2Y = l2CursorY + (l2.height - l2.l2Height) / 2
      const l2El = shapeEl(l2X, l2Y, l2Width, l2.l2Height, l2.text, {
        strokeWidth: 1.1,
        borderRadius: 7,
        fontSize: 12,
        fontWeight: 400,
        textAlign: 'left',
      })
      elements.push(l2El)
      elements.push(bezierConnector(l1El, l2El, 'right', 'left', undefined, 1.2))

      let l3CursorY = l2CursorY
      for (const l3 of l2.l3Items) {
        const l3El = shapeEl(l3X, l3CursorY, l3Width, l3.height, l3.text, {
          strokeWidth: 1,
          borderRadius: 7,
          fontSize: 11.5,
          fontWeight: 400,
          textAlign: 'left',
        })
        elements.push(l3El)
        elements.push(bezierConnector(l2El, l3El, 'right', 'left', undefined, 1.1))
        l3CursorY += l3.height + effLeafGap
      }
      l2CursorY += l2.height + effLeafGap
    }
    cursorY += b.height + effBranchGap
  }
}

/** 预估单翼在自然舒展高度下的纵向占用，供动态扩张画布高度使用 */
function estimateWingNaturalHeight(
  entries: readonly BranchEntry[],
  l1Width: number,
  l2Width: number,
): number {
  if (entries.length === 0) return 0
  const leafGap = 6
  const branchGap = entries.length >= 4 ? 22 : 26
  let total = 0
  entries.forEach((entry, idx) => {
    const children = entry.branch.children ?? []
    if (children.length === 0) {
      total += measureBoxHeight(formatNodeText(entry.branch), l1Width, 13.5, 44)
    } else {
      const l1H = measureBoxHeight(formatNodeText(entry.branch), l1Width, 13.5, 44)
      const childSum =
        children.reduce(
          (sum, child) => sum + measureBoxHeight(formatNodeText(child, true), l2Width, 12, 38),
          0,
        ) +
        Math.max(0, children.length - 1) * leafGap
      total += Math.max(l1H, childSum)
    }
    if (idx > 0) total += branchGap
  })
  return total
}

export function layoutMindmap(spec: MindmapSpec): SceneLayout {
  if (spec.layout === 'fishbone' || spec.layout === 'tree') return layoutBranchDiagram(spec)
  const elements: CanvasElement[] = []

  const hasSubtitle = spec.subtitle !== undefined && spec.subtitle !== ''
  const graphTop = hasSubtitle ? 104 : 80
  const depth = maxBranchDepth(spec.branches)
  const effectiveLayout = spec.layout ?? (depth >= 3 ? 'right' : 'balanced')

  const entries: BranchEntry[] = spec.branches.map((branch) => ({
    branch,
    weight: branchLeafWeight(branch),
  }))

  const totalLeafCount = spec.branches.reduce(
    (sum, b) => sum + Math.max(1, b.children?.length ?? 0),
    0,
  )
  // 动态画幅：常规中小型导图保持 1200×800；高密度多分支多叶导图随内容自动舒展扩张
  const canvasWidth = effectiveLayout === 'balanced' && totalLeafCount > 20 ? 1440 : CANVAS_WIDTH
  const rootWidth = Math.max(134, Math.min(168, Math.ceil(visualEmWidth(spec.root) * 16.5 + 32)))
  const rootHeight = measureBoxHeight(spec.root, rootWidth, 16, 52)

  if (effectiveLayout === 'right') {
    const naturalH = estimateWingNaturalHeight(entries, 210, 420)
    const canvasHeight = Math.max(CANVAS_HEIGHT, Math.ceil((graphTop + naturalH + 44) / 40) * 40)
    const graphHeight = canvasHeight - 32 - graphTop
    elements.push(
      textEl(48, 28, canvasWidth - 96, 38, spec.title, {
        fontSize: 26,
        fontWeight: 700,
        textAlign: 'center',
      }),
    )
    if (hasSubtitle) {
      elements.push(
        textEl(48, 68, canvasWidth - 96, 24, spec.subtitle!, {
          fontSize: 13.5,
          opacity: 0.72,
          textAlign: 'center',
        }),
      )
    }
    const rootY = graphTop + (graphHeight - rootHeight) / 2
    const rootX = SAFE_X + 10
    const root = shapeEl(rootX, rootY, rootWidth, rootHeight, spec.root, {
      fill: MINDMAP_THEME.rootFill,
      stroke: MINDMAP_THEME.rootStroke,
      strokeWidth: 1.5,
      borderRadius: 16,
      fontSize: 16,
      fontWeight: 700,
      color: MINDMAP_THEME.rootText,
      textAlign: 'center',
    })
    elements.push(root)
    layoutRightTree(entries, root, graphTop, graphHeight, depth, elements)
    return { elements, width: canvasWidth, height: canvasHeight }
  }

  // balanced：左右双翼放射，按两翼自然总高动态扩张画幅高度
  const { right, left } = partitionBalancedWings(entries)
  const rightHasChildren = right.some((e) => (e.branch.children?.length ?? 0) > 0)
  const leftHasChildren = left.some((e) => (e.branch.children?.length ?? 0) > 0)

  const rootX = (canvasWidth - rootWidth) / 2
  const rootToL1Gap = canvasWidth > CANVAS_WIDTH ? 56 : 48
  const l1ToL2Gap = canvasWidth > CANVAS_WIDTH ? 44 : 38
  const rightStart = rootX + rootWidth + rootToL1Gap
  const rightAvail = canvasWidth - SAFE_X - rightStart
  const leftEnd = rootX - rootToL1Gap
  const leftAvail = leftEnd - SAFE_X

  const rightL1Width = rightHasChildren
    ? Math.min(canvasWidth > CANVAS_WIDTH ? 196 : 168, Math.floor(rightAvail * 0.39))
    : rightAvail
  const rightL2Width = rightHasChildren ? Math.max(150, rightAvail - rightL1Width - l1ToL2Gap) : 0
  const leftL1Width = leftHasChildren
    ? Math.min(canvasWidth > CANVAS_WIDTH ? 196 : 168, Math.floor(leftAvail * 0.39))
    : leftAvail
  const leftL2Width = leftHasChildren ? Math.max(150, leftAvail - leftL1Width - l1ToL2Gap) : 0

  const rightNaturalH = estimateWingNaturalHeight(right, rightL1Width, rightL2Width)
  const leftNaturalH = estimateWingNaturalHeight(left, leftL1Width, leftL2Width)
  const maxNaturalH = Math.max(rightNaturalH, leftNaturalH)
  const canvasHeight =
    graphTop + maxNaturalH + 40 > CANVAS_HEIGHT
      ? Math.ceil((graphTop + maxNaturalH + 44) / 40) * 40
      : CANVAS_HEIGHT
  const graphHeight = canvasHeight - 30 - graphTop

  // 顶部标题区（不硬编码文字颜色，自动适配浅色/深色主题）
  elements.push(
    textEl(48, 28, canvasWidth - 96, 38, spec.title, {
      fontSize: 26,
      fontWeight: 700,
      textAlign: 'center',
    }),
  )
  if (hasSubtitle) {
    elements.push(
      textEl(48, 68, canvasWidth - 96, 24, spec.subtitle!, {
        fontSize: 13.5,
        opacity: 0.72,
        textAlign: 'center',
      }),
    )
  }

  const rootY = graphTop + (graphHeight - rootHeight) / 2
  const root = shapeEl(rootX, rootY, rootWidth, rootHeight, spec.root, {
    fill: MINDMAP_THEME.rootFill,
    stroke: MINDMAP_THEME.rootStroke,
    strokeWidth: 1.5,
    borderRadius: 16,
    fontSize: 16,
    fontWeight: 700,
    color: MINDMAP_THEME.rootText,
    textAlign: 'center',
  })
  elements.push(root)

  const rightMetrics: WingMetrics = {
    hasChildren: rightHasChildren,
    l1X: rightStart,
    l1Width: rightL1Width,
    l2X: rightStart + rightL1Width + l1ToL2Gap,
    l2Width: rightL2Width,
  }
  const leftMetrics: WingMetrics = {
    hasChildren: leftHasChildren,
    l1X: leftEnd - leftL1Width,
    l1Width: leftL1Width,
    l2X: SAFE_X,
    l2Width: leftL2Width,
  }

  layoutWing('right', right, root, rightMetrics, graphTop, graphHeight, elements)
  layoutWing('left', left, root, leftMetrics, graphTop, graphHeight, elements)

  return { elements, width: canvasWidth, height: canvasHeight }
}
