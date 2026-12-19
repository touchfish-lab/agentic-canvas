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
import { estimateBlockHeight, fitCard } from './measure'

const palette = {
  ink: { fill: '#173B52', stroke: '#245B70', color: '#F5FAFC' },
  major: [
    { fill: '#E5F0F4', stroke: '#5F8B9D', color: '#173B52' },
    { fill: '#EEEAF5', stroke: '#8978A9', color: '#352C4A' },
    { fill: '#E8F1EA', stroke: '#6C9478', color: '#294D36' },
  ],
  minor: { fill: '#F5F7F6', stroke: '#C4D0CE', color: '#344B51' },
  highlight: { fill: '#FFF0EC', stroke: '#C85850', color: '#762E2A' },
  line: '#72919A',
} as const

function id(prefix: string): string {
  return createId(`branch-${prefix}`)
}

function shape(
  text: string,
  x: number,
  y: number,
  width: number,
  baseHeight: number,
  colors: { readonly fill: string; readonly stroke: string; readonly color: string },
  options: { readonly fontSize?: number; readonly weight?: number; readonly radius?: number } = {},
): ShapeElement {
  const fontSize = options.fontSize ?? 14
  const size = fitCard({ width, height: baseHeight }, text, false, fontSize)
  return {
    id: id('node'),
    type: 'shape',
    shapeKind: 'rectangle',
    text,
    position: { x: Math.round(x), y: Math.round(y) },
    size,
    style: {
      ...colors,
      fontSize,
      fontWeight: options.weight ?? 500,
      borderRadius: options.radius ?? 12,
      strokeWidth: options.weight === undefined ? 1.35 : 1.8,
      textAlign: 'center',
    },
  }
}

function text(
  value: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fontSize: number,
  color: string,
): TextElement {
  return {
    id: id('label'),
    type: 'text',
    text: value,
    position: { x: Math.round(x), y: Math.round(y) },
    size: { width: Math.round(width), height: Math.round(height) },
    style: { fontSize, fontWeight: 650, color, textAlign: 'left' },
  }
}

function connector(
  from: CanvasElement,
  to: CanvasElement,
  fromAnchor: AnchorPosition,
  toAnchor: AnchorPosition,
  stroke: string,
): ConnectorElement {
  const endpoints = computeConnectorEndpoints(from, to, fromAnchor, toAnchor)
  return {
    id: id('edge'),
    type: 'connector',
    fromId: from.id,
    toId: to.id,
    fromAnchor,
    toAnchor,
    position: {
      x: Math.min(endpoints.from.x, endpoints.to.x),
      y: Math.min(endpoints.from.y, endpoints.to.y),
    },
    size: {
      width: Math.max(1, Math.abs(endpoints.to.x - endpoints.from.x)),
      height: Math.max(1, Math.abs(endpoints.to.y - endpoints.from.y)),
    },
    text: '',
    style: { stroke, strokeWidth: 2, arrowEnd: false, pathStyle: 'straight' },
  }
}

function nodeText(node: MindmapNode): string {
  return node.detail ? `${node.label}\n${node.detail}` : node.label
}

function header(spec: MindmapSpec, width: number, elements: CanvasElement[]) {
  const w = width - 96
  const h = Math.ceil(estimateBlockHeight(spec.title, w - 24, 26)) + 14
  elements.push(text(spec.title, 48, 36, w, h, 26, '#243B48'))
  let y = 36 + h
  if (spec.subtitle) {
    const subHeight = Math.ceil(estimateBlockHeight(spec.subtitle, w - 24, 15)) + 14
    elements.push(text(spec.subtitle, 48, y, w, subHeight, 15, '#657983'))
    y += subHeight
  }
  return y + 32
}

/** 每对上下鱼刺共用一段主骨。原因沿斜骨逐行对接，验证便签在所属原因外侧独立排版。 */
function fishbone(spec: MindmapSpec): SceneLayout {
  const elements: CanvasElement[] = []
  const head = shape(spec.root, 0, 0, 208, 84, palette.ink, { fontSize: 18, weight: 700 })
  const groups = spec.branches.map((branch, i) => {
    const colors = palette.major[Math.floor(i / 2) % palette.major.length]!
    const major = shape(
      nodeText(branch),
      0,
      0,
      188,
      50,
      branch.highlight ? palette.highlight : colors,
      { fontSize: 16, weight: 700 },
    )
    const causes = (branch.children ?? []).map((cause) => {
      const card = shape(
        nodeText(cause),
        0,
        0,
        196,
        46,
        cause.highlight ? palette.highlight : palette.minor,
        { fontSize: 14, weight: cause.highlight ? 650 : 500, radius: 9 },
      )
      const notes = (cause.children ?? []).map((note) =>
        shape(
          nodeText(note),
          0,
          0,
          196,
          34,
          note.highlight
            ? palette.highlight
            : { fill: '#FFF7DA', stroke: '#D3B363', color: '#604D21' },
          { fontSize: 13, radius: 5 },
        ),
      )
      const height = notes.reduce((sum, note) => sum + 6 + note.size.height, card.size.height)
      return { card, notes, height }
    })
    return { major, causes, colors }
  })
  const maxRows = Math.max(1, ...groups.map((g) => g.causes.length))
  const rowHeights = Array.from(
    { length: maxRows },
    (_, i) => Math.max(46, ...groups.map((g) => g.causes[i]?.height ?? 0)) + 16,
  )
  const reach = rowHeights.reduce((a, b) => a + b, 0) + 42
  const titleHeight = Math.max(...groups.map((g) => g.major.size.height))
  const column =
    Math.max(
      ...groups
        .flatMap((g) => [g.major, ...g.causes.flatMap((c) => [c.card, ...c.notes])])
        .map((n) => n.size.width),
    ) + 194
  const spineEnd = 48 + Math.ceil(groups.length / 2) * column
  const width = spineEnd + head.size.width + 96
  const spineY = header(spec, width, elements) + titleHeight + reach
  const joint = (x: number, y: number, stroke: string): ShapeElement => ({
    id: id('joint'),
    type: 'shape',
    shapeKind: 'circle',
    text: '',
    position: { x: x - 3, y: y - 3 },
    size: { width: 6, height: 6 },
    style: { fill: stroke, stroke, strokeWidth: 1 },
  })
  const spine = [joint(48, spineY, palette.line)]
  groups.forEach(({ major, causes, colors }, index) => {
    const upper = index % 2 === 0
    const direction = upper ? -1 : 1
    const x = 48 + (Math.floor(index / 2) + 1) * column - 38
    if (upper) spine.push(joint(x, spineY, palette.line))
    let previous = spine.at(-1)!
    let distance = 20
    const attach = (node: ShapeElement) => {
      elements.push(
        node,
        connector(
          previous,
          node,
          upper ? 'top' : 'bottom',
          upper ? 'bottom' : 'top',
          colors.stroke,
        ),
      )
      previous = node
    }
    causes.forEach(({ card: cause, notes, height }, i) => {
      const pitch = rowHeights[i]!
      const offset = distance + (pitch - height + cause.size.height) / 2
      const rowX = x - Math.round((126 * offset) / reach)
      const rowY = spineY + direction * offset
      attach(joint(rowX, rowY, colors.stroke))
      const highlighted = cause.style.stroke === palette.highlight.stroke
      const card = {
        ...cause,
        position: {
          x: x - Math.ceil((126 * (distance + pitch)) / reach) - 28 - cause.size.width,
          y: rowY - cause.size.height / 2,
        },
      }
      elements.push(
        card,
        connector(
          card,
          previous,
          'right',
          'left',
          highlighted ? palette.highlight.stroke : colors.stroke,
        ),
      )
      let edge = rowY + (direction * cause.size.height) / 2
      for (const note of notes) {
        edge += direction * 6
        elements.push({
          ...note,
          position: {
            x: card.position.x + card.size.width - note.size.width,
            y: upper ? edge - note.size.height : edge,
          },
        })
        edge += direction * note.size.height
      }
      distance += pitch
    })
    attach({
      ...major,
      position: {
        x: x - 126 - major.size.width / 2,
        y: spineY + direction * reach - (upper ? major.size.height : 0),
      },
    })
  })
  const result = { ...head, position: { x: spineEnd + 48, y: spineY - head.size.height / 2 } }
  elements.push(...spine, result)
  spine.forEach((pin, i) =>
    elements.push(connector(pin, spine[i + 1] ?? result, 'right', 'left', palette.ink.stroke)),
  )
  return { elements, width, height: spineY + reach + titleHeight + 48 }
}

interface Team {
  card: ShapeElement
  children: Team[]
  width: number
}

/** 子树按实际宽度分组，整层高度以最长正文为准，保证同层连线共用水平通道。 */
function tree(spec: MindmapSpec): SceneLayout {
  const elements: CanvasElement[] = []
  const heights: number[] = []
  function measure(node: MindmapNode, depth: number, family: number): Team {
    const colors =
      depth === 0
        ? palette.ink
        : depth === 1
          ? palette.major[family % palette.major.length]!
          : palette.minor
    const card = shape(
      nodeText(node),
      0,
      0,
      [220, 176, 148][depth] ?? 148,
      depth === 0 ? 68 : 56,
      node.highlight ? palette.highlight : colors,
      { fontSize: [18, 16, 14][depth] ?? 14, weight: depth < 2 ? 700 : 500 },
    )
    heights[depth] = Math.max(heights[depth] ?? 0, card.size.height)
    const children = (node.children ?? []).map((n, i) =>
      measure(n, depth + 1, depth === 0 ? i : family),
    )
    const gap = depth === 0 ? 40 : 16
    const width = Math.max(
      card.size.width,
      children.reduce((sum, c) => sum + c.width + gap, 0) - gap,
    )
    return { card, children, width }
  }
  const root = measure({ label: spec.root, children: spec.branches }, 0, 0)
  const width = root.width + 96
  const top = header(spec, width, elements)
  function place(team: Team, x: number, y: number, depth: number) {
    const height = heights[depth]!
    const card = {
      ...team.card,
      position: { x: x + (team.width - team.card.size.width) / 2, y },
      size: { ...team.card.size, height },
    }
    elements.push(card)
    const gap = depth === 0 ? 40 : 16
    const span = team.children.reduce((sum, c) => sum + c.width + gap, 0) - gap
    let left = x + (team.width - span) / 2
    for (const child of team.children) {
      place(child, left, y + height + 80, depth + 1)
      elements.push(
        connector(
          card,
          child.card,
          'bottom',
          'top',
          child.card.style.stroke === palette.highlight.stroke
            ? palette.highlight.stroke
            : palette.line,
        ),
      )
      left += child.width + gap
    }
    team.card = card
  }
  place(root, 48, top, 0)
  return { elements, width, height: top + heights.reduce((sum, h) => sum + h + 80, 0) - 32 }
}

export function layoutBranchDiagram(spec: MindmapSpec): SceneLayout {
  return spec.layout === 'fishbone' ? fishbone(spec) : tree(spec)
}
