/** product-mindmap: 固定版式的产品结构图 + 规格参数卡。 */

import type {
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  TextElement,
} from '../../shared/element'
import { computeConnectorEndpoints } from '../../shared/geometry'
import type { ProductMindmapSpec, SceneLayout } from './types'
import { createId } from '../../shared/id'

const CANVAS_WIDTH = 1200
const CANVAS_HEIGHT = 800
const PALETTE = [{ fill: '#f1f5f9', stroke: '#94a3b8', text: '#0f172a', line: '#94a3b8' }] as const

function id(prefix: string): string {
  return createId(`scene-${prefix}`)
}

function text(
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

function shape(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: ShapeElement['style'],
  shapeKind: ShapeElement['shapeKind'] = 'rectangle',
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind,
    position: { x: Math.round(x), y: Math.round(y) },
    size: { width: Math.round(width), height: Math.round(height) },
    text: content,
    style,
  }
}

function connector(from: CanvasElement, to: CanvasElement, stroke: string): ConnectorElement {
  const endpoints = computeConnectorEndpoints(from, to, 'right', 'left')
  return {
    id: id('connector'),
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    fromAnchor: 'right',
    toAnchor: 'left',
    position: {
      x: Math.round(Math.min(endpoints.from.x, endpoints.to.x)),
      y: Math.round(Math.min(endpoints.from.y, endpoints.to.y)),
    },
    size: {
      width: Math.max(1, Math.round(Math.abs(endpoints.to.x - endpoints.from.x))),
      height: Math.max(1, Math.round(Math.abs(endpoints.to.y - endpoints.from.y))),
    },
    text: '',
    style: { stroke, strokeWidth: 2, arrowEnd: false, pathStyle: 'bezier' },
  }
}

/** 估算文本多行高度，避免被渲染层 fitFontSize 压缩成极小字号 */
function measureTextHeight(
  content: string,
  boxWidth: number,
  fontSize: number,
  minHeight: number,
  maxHeight: number,
): number {
  const usable = Math.max(40, boxWidth - 16)
  let lines = 0
  for (const para of content.split(/\r?\n/)) {
    let ems = 0
    for (const ch of para) ems += ch.charCodeAt(0) > 255 ? 1.02 : 0.56
    lines += Math.max(1, Math.ceil((ems * fontSize) / usable))
  }
  const needed = Math.ceil(Math.max(1, lines) * fontSize * 1.45 + 14)
  return Math.max(minHeight, Math.min(maxHeight, needed))
}

export function layoutProductMindmap(spec: ProductMindmapSpec): SceneLayout {
  const elements: CanvasElement[] = []

  // 标题区（省略 color 以便自适应浅/深画布主题色）
  elements.push(
    text(56, 34, 1088, 40, spec.title, {
      fontSize: 30,
      fontWeight: 700,
      textAlign: 'center',
    }),
  )
  if (spec.subtitle !== undefined) {
    elements.push(
      text(56, 78, 1088, 24, spec.subtitle, {
        fontSize: 14,
        opacity: 0.74,
        textAlign: 'center',
      }),
    )
  }

  // 左侧结构树（保持左上角 x<130、y 120..180 留空，兼顾舒朗呼吸感与 Scene Frame 拖拽重排兼容性）
  const branchX = 330
  const branchWidth = 286
  const branchCount = spec.branches.length
  const branchGap = 12
  const graphTop = 148
  const graphHeight = 594
  const branchHeight = Math.min(
    84,
    Math.floor((graphHeight - (branchCount - 1) * branchGap) / branchCount),
  )
  const totalHeight = branchCount * branchHeight + (branchCount - 1) * branchGap
  const branchTop = graphTop + (graphHeight - totalHeight) / 2

  const rootWidth = 176
  const rootHeight = 76
  const rootX = 76
  const rootY = Math.max(
    200,
    Math.min(650 - rootHeight, branchTop + totalHeight / 2 - rootHeight / 2),
  )
  const root = shape(rootX, rootY, rootWidth, rootHeight, spec.root, {
    fill: '#1e293b',
    stroke: '#0f172a',
    strokeWidth: 1.6,
    borderRadius: 20,
    fontSize: 18,
    fontWeight: 700,
    color: '#f8fafc',
    textAlign: 'center',
  })
  elements.push(root)

  const branchItems: { readonly element: ShapeElement; readonly line: string }[] = []
  spec.branches.forEach((branch, index) => {
    const y = branchTop + index * (branchHeight + branchGap)
    const palette = PALETTE[index % PALETTE.length]!
    const content = branch.detail === undefined ? branch.label : `${branch.label}\n${branch.detail}`
    const element = shape(branchX, y, branchWidth, branchHeight, content, {
      fill: palette.fill,
      stroke: palette.stroke,
      strokeWidth: 1.5,
      borderRadius: 12,
      fontSize: 13.5,
      fontWeight: 600,
      color: palette.text,
      textAlign: 'left',
    })
    branchItems.push({ element, line: palette.line })
    elements.push(element)
  })

  // 右侧参数卡：根据实际内容动态计算卡片高度并垂直居中，消除底部结论胶囊上方大片留白
  const cardX = 678
  const cardWidth = 468
  const innerX = cardX + 26
  const innerWidth = cardWidth - 52
  const cardTopLimit = 122
  const cardBottomLimit = 760
  const maxCardHeight = cardBottomLimit - cardTopLimit

  const headerHeight = 28
  const introText = spec.intro
  const introHeight =
    introText === undefined ? 0 : measureTextHeight(introText, innerWidth, 13, 38, 72)
  const suitableText = spec.suitableFor === undefined ? undefined : `适合人群：${spec.suitableFor}`
  const suitableHeight =
    suitableText === undefined ? 0 : measureTextHeight(suitableText, innerWidth, 13, 34, 58)
  const conclusionHeight =
    spec.conclusion === undefined ? 0 : measureTextHeight(spec.conclusion, innerWidth, 13, 64, 78)

  const fixedVertical =
    20 + // 顶部内边距
    headerHeight +
    14 +
    (introHeight > 0 ? introHeight + 12 : 0) +
    (suitableHeight > 0 ? suitableHeight + 12 : 0) +
    (conclusionHeight > 0 ? conclusionHeight + 14 : 0) +
    18 // 底部内边距

  const specRowStep = Math.max(
    28,
    Math.min(38, Math.floor((maxCardHeight - fixedVertical) / Math.max(1, spec.specs.length))),
  )
  const specsBlockHeight = spec.specs.length * specRowStep
  const cardHeight = Math.min(maxCardHeight, fixedVertical + specsBlockHeight)
  const cardY = Math.max(cardTopLimit, Math.round(graphTop + (graphHeight - cardHeight) / 2))

  elements.push(
    shape(cardX, cardY, cardWidth, cardHeight, '', {
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      strokeWidth: 1.4,
      borderRadius: 16,
    }),
    text(innerX, cardY + 20, innerWidth, headerHeight, '参数速览', {
      fontSize: 16,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'left',
    }),
  )

  let cursorY = cardY + 20 + headerHeight + 14
  if (introText !== undefined) {
    elements.push(
      text(innerX, cursorY, innerWidth, introHeight, introText, {
        fontSize: 13,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    cursorY += introHeight + 12
  }

  const rowHeight = Math.min(28, specRowStep - 2)
  spec.specs.forEach((item, index) => {
    const y = cursorY + index * specRowStep
    elements.push(
      text(innerX, y, 148, rowHeight, item.label, {
        fontSize: 13,
        color: '#64748b',
        textAlign: 'left',
      }),
      text(innerX + 150, y, innerWidth - 150, rowHeight, item.value, {
        fontSize: 13,
        fontWeight: 600,
        color: '#0f172a',
        textAlign: 'right',
      }),
    )
  })
  cursorY += specsBlockHeight

  if (suitableText !== undefined) {
    cursorY += 10
    elements.push(
      text(innerX, cursorY, innerWidth, suitableHeight, suitableText, {
        fontSize: 13,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    cursorY += suitableHeight
  }

  if (spec.conclusion !== undefined) {
    const pillY = Math.min(cardY + cardHeight - conclusionHeight - 16, cursorY + 12)
    elements.push(
      shape(innerX, pillY, innerWidth, conclusionHeight, spec.conclusion, {
        fill: '#fef3c7',
        stroke: '#f59e0b',
        strokeWidth: 1.3,
        borderRadius: 12,
        fontSize: 13,
        fontWeight: 600,
        color: '#92400e',
        textAlign: 'center',
      }),
    )
  }

  // 平滑曲线连线：根节点到每个分支
  for (const item of branchItems) {
    elements.push(connector(root, item.element, item.line))
  }

  return { elements, width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
}
