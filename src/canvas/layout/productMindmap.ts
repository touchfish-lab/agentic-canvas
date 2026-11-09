/** product-mindmap:固定版式的产品结构图 + 参数卡。 */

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
const PALETTE = [
  { fill: '#eff6ff', stroke: '#60a5fa' },
  { fill: '#f5f3ff', stroke: '#a78bfa' },
  { fill: '#fff7ed', stroke: '#fb923c' },
  { fill: '#ecfdf5', stroke: '#34d399' },
  { fill: '#fdf2f8', stroke: '#f472b6' },
  { fill: '#fefce8', stroke: '#facc15' },
  { fill: '#f0fdfa', stroke: '#2dd4bf' },
  { fill: '#f8fafc', stroke: '#94a3b8' },
] as const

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
    position: { x, y },
    size: { width, height },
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
    position: { x, y },
    size: { width, height },
    text: content,
    style,
  }
}

function connector(from: CanvasElement, to: CanvasElement): ConnectorElement {
  const endpoints = computeConnectorEndpoints(from, to, 'right', 'left')
  return {
    id: id('connector'),
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    fromAnchor: 'right',
    toAnchor: 'left',
    position: {
      x: Math.min(endpoints.from.x, endpoints.to.x),
      y: Math.min(endpoints.from.y, endpoints.to.y),
    },
    size: {
      width: Math.abs(endpoints.to.x - endpoints.from.x),
      height: Math.abs(endpoints.to.y - endpoints.from.y),
    },
    text: '',
    style: { stroke: '#94a3b8', strokeWidth: 2, arrowEnd: true },
  }
}

export function layoutProductMindmap(spec: ProductMindmapSpec): SceneLayout {
  const elements: CanvasElement[] = []

  // 标题区
  elements.push(
    text(56, 40, 1088, 42, spec.title, {
      fontSize: 34,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'center',
    }),
  )
  if (spec.subtitle !== undefined) {
    elements.push(
      text(56, 88, 1088, 26, spec.subtitle, {
        fontSize: 15,
        color: '#64748b',
        textAlign: 'center',
      }),
    )
  }

  // 左侧结构树
  const branchX = 350
  const branchWidth = 250
  const branchCount = spec.branches.length
  const branchGap = 14
  const graphTop = 160
  const graphHeight = 570
  const branchHeight = Math.min(88, (graphHeight - (branchCount - 1) * branchGap) / branchCount)
  const totalHeight = branchCount * branchHeight + (branchCount - 1) * branchGap
  const branchTop = graphTop + (graphHeight - totalHeight) / 2
  const rootWidth = 190
  const rootHeight = 120
  const rootX = 80
  const rootY = Math.min(650 - rootHeight, branchTop + totalHeight / 2 - rootHeight / 2)
  const root = shape(
    rootX,
    Math.max(140, rootY),
    rootWidth,
    rootHeight,
    spec.root,
    {
      fill: '#dbeafe',
      stroke: '#2563eb',
      strokeWidth: 2,
      borderRadius: 28,
      fontSize: 20,
      fontWeight: 700,
      color: '#1e3a8a',
      textAlign: 'center',
    },
    'circle',
  )
  elements.push(root)

  const branchElements: ShapeElement[] = []
  spec.branches.forEach((branch, index) => {
    const y = branchTop + index * (branchHeight + branchGap)
    const palette = PALETTE[index % PALETTE.length]!
    const content = branch.detail === undefined ? branch.label : `${branch.label}\n${branch.detail}`
    const element = shape(branchX, y, branchWidth, branchHeight, content, {
      fill: palette.fill,
      stroke: palette.stroke,
      strokeWidth: 1.6,
      borderRadius: 12,
      fontSize: 15,
      fontWeight: 600,
      color: '#1e293b',
      textAlign: 'center',
    })
    branchElements.push(element)
    elements.push(element)
  })

  // 右侧参数卡
  const cardX = 680
  const cardY = 120
  const cardWidth = 464
  const cardHeight = 620
  const innerX = cardX + 26
  const innerWidth = cardWidth - 52
  elements.push(
    shape(cardX, cardY, cardWidth, cardHeight, '', {
      fill: '#ffffff',
      stroke: '#475569',
      strokeWidth: 1.5,
      borderRadius: 16,
    }),
    text(innerX, cardY + 18, innerWidth, 26, '参数速览', {
      fontSize: 16,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'left',
    }),
  )

  let specTop = cardY + 68
  if (spec.intro !== undefined) {
    elements.push(
      text(innerX, specTop, innerWidth, 64, spec.intro, {
        fontSize: 13,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    specTop += 74
  }

  spec.specs.forEach((item, index) => {
    const y = specTop + index * 40
    elements.push(
      text(innerX, y, 150, 28, item.label, {
        fontSize: 13,
        color: '#64748b',
        textAlign: 'left',
      }),
      text(innerX + 150, y, innerWidth - 150, 28, item.value, {
        fontSize: 13,
        fontWeight: 600,
        color: '#1e293b',
        textAlign: 'right',
      }),
    )
  })

  const afterSpecs = specTop + spec.specs.length * 40
  if (spec.suitableFor !== undefined) {
    elements.push(
      text(innerX, afterSpecs + 10, innerWidth, 28, `适合人群：${spec.suitableFor}`, {
        fontSize: 13,
        color: '#475569',
        textAlign: 'left',
      }),
    )
  }

  if (spec.conclusion !== undefined) {
    const pillY = cardY + cardHeight - 74
    elements.push(
      shape(innerX, pillY, innerWidth, 48, spec.conclusion, {
        fill: '#fef3c7',
        stroke: '#f59e0b',
        strokeWidth: 1.5,
        borderRadius: 12,
        fontSize: 14,
        fontWeight: 600,
        color: '#92400e',
        textAlign: 'center',
      }),
    )
  }

  // 树连线:根节点到每个分支
  for (const branch of branchElements) {
    elements.push(connector(root, branch))
  }

  return { elements, width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
}
