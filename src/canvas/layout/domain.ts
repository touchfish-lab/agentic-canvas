import type { MutableLayoutDraft } from '../../tools/builtin/create-elements-layout'
import { compactColumns, foldedCell } from './compactGrid'
import { fitCard } from './measure'

export const palette = {
  neutral: { fill: '#F8F8F5', color: '#273742', stroke: '#BFC9CD' },
  primary: { fill: '#DFEDF7', color: '#163F60', stroke: '#46789A' },
  secondary: { fill: '#EEEAF7', color: '#493868', stroke: '#998AB8' },
  risk: { fill: '#FFF1D8', color: '#704009', stroke: '#CF9437' },
  success: { fill: '#DFF3EA', color: '#12523F', stroke: '#368269' },
}
export const emphasis = { stroke: '#147560', strokeWidth: 2.5 }

interface Ink {
  readonly rgb: number[]
  readonly alpha: number
}

let colorContext: CanvasRenderingContext2D | null | undefined
const resolvedColors = new Map<string, Ink>()

/** 命名色和 HSL 等由浏览器解析，动态颜色不应在脱离原元素时固化。 */
function staticCssInk(text: string): Ink | undefined {
  if (
    typeof document === 'undefined' ||
    typeof CanvasRenderingContext2D === 'undefined' ||
    !/^(?:[a-z]+|(?:hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\))$/i.test(text) ||
    /currentcolor|\bfrom\b|^(?:inherit|initial|unset|revert|none)$/i.test(text)
  )
    return
  const cached = resolvedColors.get(text)
  if (cached) return cached
  if (colorContext === undefined) {
    const pixel = document.createElement('canvas')
    pixel.width = pixel.height = 1
    colorContext = pixel.getContext('2d', { willReadFrequently: true })
  }
  if (!colorContext) return
  // 无效值不会更新 fillStyle。先复位为透明，避免沿用上一个节点的颜色。
  colorContext.fillStyle = 'transparent'
  colorContext.fillStyle = text
  // 常见颜色直接读取浏览器规范化的值，避免像素回读和半透明通道的量化误差。
  let ink = parseSrgb(colorContext.fillStyle)
  if (!ink) {
    try {
      colorContext.clearRect(0, 0, 1, 1)
      colorContext.fillRect(0, 0, 1, 1)
      const pixel = colorContext.getImageData(0, 0, 1, 1).data
      ink = { rgb: [pixel[0]!, pixel[1]!, pixel[2]!], alpha: pixel[3]! / 255 }
    } catch {
      // 限制画布回读的浏览器保留原样式。
      return
    }
  }
  if (resolvedColors.size >= 128) resolvedColors.clear()
  resolvedColors.set(text, ink)
  return ink
}

function parseInk(value: string): Ink | undefined {
  if (typeof value !== 'string') return
  const text = value.trim()
  return parseSrgb(text) ?? staticCssInk(text)
}

function parseSrgb(text: string): Ink | undefined {
  const hex = text.match(/^#([a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex
    const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
    return { rgb, alpha: full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1 }
  }
  const body = text.match(/^rgba?\(([^()]*)\)$/i)?.[1]
  if (!body) return
  const [channels, opacity, ...extra] = body.split('/')
  if (!channels || extra.length) return
  const legacy = channels.includes(',')
  const parts = channels
    .trim()
    .split(legacy ? ',' : /\s+/)
    .map((v) => v.trim())
  if (legacy && opacity !== undefined) return
  const alpha = legacy && parts.length === 4 ? parts.pop()! : (opacity?.trim() ?? '1')
  if (parts.length !== 3 || ![...parts, alpha].every((v) => /^(?:\d+|\d*\.\d+)%?$/.test(v))) return
  const channel = (v: string, max: number) =>
    Math.min(max, parseFloat(v) * (v.endsWith('%') ? max / 100 : 1))
  return { rgb: parts.map((v) => channel(v, 255)), alpha: channel(alpha, 1) }
}

function luminance(rgb: number[]) {
  return rgb.reduce((acc, x, i) => {
    const v = x / 255
    return (
      acc + [0.2126, 0.7152, 0.0722][i]! * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    )
  }, 0)
}
export function readableInk(fill: string, color: string) {
  const base = parseInk(fill)
  if (!base || base.alpha !== 1) return color
  const ink = parseInk(color)
  if (!ink || ink.alpha === 0) return color
  // 先在实色背景上合成文字，再将 sRGB 转为线性亮度。保留已达标的原始样式。
  const bg = luminance(base.rgb)
  const fg = luminance(ink.rgb.map((v, i) => v * ink.alpha + base.rgb[i]! * (1 - ink.alpha)))
  if ((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5) return color
  return bg > 0.179 ? '#000000' : '#ffffff'
}

export type DomainLayout = 'bracket' | 'swimlane' | 'roadmap'
// 对阵树和泳道默认使用无向线，工具预检和最终布局必须采用同一方向。
export function domainEndArrow(mode: DomainLayout): boolean {
  return mode === 'roadmap'
}

export function isDomain(value: unknown): value is DomainLayout {
  return value === 'bracket' || value === 'swimlane' || value === 'roadmap'
}

/** 仅在移出独立的顶部标题后恰好能组成完整的泳道行时，才从阶段中移出标题。 */
function swimlaneTitle(notes: readonly MutableLayoutDraft[], count: number) {
  const first = notes[0]
  if (!first || notes.length < 3 || count % notes.length !== 0) return
  if (count % (notes.length + 1) === 0) return
  if (typeof first.style.fontSize === 'number' && first.style.fontSize >= 20) return first
  if (first.hasExplicitSize && first.size.width >= 480) return first
}

/** 识别里程碑前独立的标题区。逐项批注仍按原顺序与卡片配对。 */
function roadmapHeaders(
  drafts: readonly MutableLayoutDraft[],
  cards: readonly MutableLayoutDraft[],
) {
  const firstCard = drafts.findIndex((node) => node.kind === 'shape')
  if (firstCard < 1) return []
  const leading = drafts.slice(0, firstCard)
  if (leading.some((node) => node.kind !== 'text')) return []
  const header = (node: MutableLayoutDraft) =>
    Number(node.style.fontSize) >= 20 || (node.hasExplicitSize && node.size.width >= 480)
  if (!leading.some(header)) return []
  const top = Math.min(...cards.map((card) => card.position.y))
  if (leading.every((node) => node.hasExplicitPosition && node.position.y < top)) return leading
  if (drafts.filter((node) => node.kind === 'text').length === cards.length) return []
  return leading.filter(header)
}

// 输入口径：晋级树按轮列出；泳道首行是阶段，随后每行是行头和全部单元格；路线图按时间列出。
export function domainLayout(mode: DomainLayout, drafts: readonly MutableLayoutDraft[]) {
  const cards = drafts.filter((d) => d.kind === 'shape')
  const headers = mode === 'roadmap' ? roadmapHeaders(drafts, cards) : []
  const notes = drafts.filter((d) => d.kind === 'text' && !headers.includes(d))
  const title = mode === 'swimlane' ? swimlaneTitle(notes, cards.length) : undefined
  if (title) notes.shift()
  const cells = mode === 'bracket' ? cards : [...cards, ...notes]
  // 七列以上的泳道还要给行头留一列。按紧凑列宽重新换行，避免长活动撑开整周。
  const compactLanes = mode === 'swimlane' && notes.length >= 7
  const minWidth = 168
  const sizes = cells.map((cell) => {
    if (!compactLanes || cell.hasExplicitSize || cell.size.width <= minWidth) return cell.size
    return fitCard(
      { width: minWidth, height: cell.size.height },
      cell.text ?? '',
      cell.shapeKind === 'diamond',
      Number(cell.style.fontSize),
    )
  })
  const width = Math.max(minWidth, ...sizes.map((size) => size.width))
  const height = Math.max(compactLanes ? minWidth / 2 : 72, ...sizes.map((size) => size.height))
  const gap = mode === 'bracket' ? 96 : compactLanes ? 16 : 40
  let top = title ? 64 + title.size.height + 24 : 64
  const place = (d: MutableLayoutDraft, col: number, row: number, tone: keyof typeof palette) => {
    d.size = { width, height }
    d.position = { x: 48 + col * (width + gap), y: top + row * (height + 36) }
    Object.assign(d.style, {
      ...palette[tone],
      borderRadius: 10,
      textAlign: 'center',
      fontWeight: 600,
      ...d.style,
    })
  }
  if (mode === 'bracket') {
    let start = 0
    for (let n = (cards.length + 1) / 2, round = 0; n >= 1; n = Math.floor(n / 2), round++) {
      const stride = 2 ** round
      for (let i = 0; i < n; i++)
        place(
          cards[start + i]!,
          round,
          i * stride + (stride - 1) / 2,
          n === 1 ? 'success' : round === 0 ? 'neutral' : 'primary',
        )
      start += n
    }
  } else if (mode === 'swimlane') {
    const cols = notes.length
    if (title) title.position = { x: 48, y: 64 }
    notes.forEach((d, i) => place(d, i + 1, 0, 'primary'))
    cards.forEach((d, i) =>
      place(
        d,
        i % (cols + 1),
        1 + Math.floor(i / (cols + 1)),
        i % (cols + 1) === 0 ? 'secondary' : 'neutral',
      ),
    )
  } else {
    const stride = notes.length ? 2 : 1
    // 以 960px 可用宽度下 60% 的可读缩放为界，宽卡片较少时也按实测尺寸折行。
    const rowWidth = cards.length * (width + gap) - gap
    const maxRowWidth = 960 / 0.6
    const cols =
      cards.length > 6 || rowWidth > maxRowWidth
        ? compactColumns(cards.length, width, (height + 36) * stride - 36, gap, 36)
        : cards.length
    for (const header of headers) {
      header.position = { x: 48, y: top }
      top += header.size.height + 16
    }
    const firstRow = headers.length && !notes.length ? 0 : 1
    cards.forEach((d, i) => {
      const { col, row } = foldedCell(i, cols)
      place(d, col, row * stride + firstRow, 'primary')
      const note = notes[i]
      const noteRow = row * stride + (cols === cards.length && i % 2 ? 2 : 0)
      if (note) place(note, col, noteRow, i % 2 ? 'risk' : 'neutral')
    })
  }
  if (mode === 'bracket')
    notes.forEach((d, i) => {
      d.position = { x: 48, y: 28 + i * 42 }
      d.size = {
        width: Math.max(width, Math.log2(cards.length + 1) * (width + gap) - gap),
        height: 36,
      }
    })
  if (mode === 'bracket')
    for (const card of cards)
      card.position = { ...card.position, y: card.position.y + notes.length * 42 }
  const byId = new Map(cells.map((cell) => [cell.tempId, cell]))
  for (const edge of drafts.filter((d) => d.kind === 'connector')) {
    const from = byId.get(edge.fromTempId ?? '')
    const to = byId.get(edge.toTempId ?? '')
    if (mode === 'roadmap' && from && to && from.position.y !== to.position.y) {
      const down = to.position.y > from.position.y
      edge.fromAnchor ??= down ? 'bottom' : 'top'
      edge.toAnchor ??= down ? 'top' : 'bottom'
    } else {
      const reversed = mode === 'roadmap' && from && to && from.position.x > to.position.x
      edge.fromAnchor ??= reversed ? 'left' : 'right'
      edge.toAnchor ??= reversed ? 'right' : 'left'
    }
    edge.style.stroke ??= '#617E8C'
    edge.style.arrowEnd ??= domainEndArrow(mode)
  }
}

// 仅为未提供边的完整晋级树或时间轴补齐确定的结构关系。
export function domainLinks(
  mode: DomainLayout,
  drafts: MutableLayoutDraft[],
  reserved: Iterable<string> = [],
) {
  const cards = drafts.filter((d) => d.kind === 'shape')
  const notes = drafts.filter((d) => d.kind === 'text')
  const n = cards.length
  if (!n) return '请提供图形节点'
  if (mode === 'swimlane')
    return !notes.length || (n % (notes.length + 1) !== 0 && !swimlaneTitle(notes, n))
      ? '泳道需要阶段列头，每行按行头和全部阶段提供卡片'
      : null
  if (mode === 'bracket' && (!Number.isInteger(Math.log2(n + 1)) || n < 3))
    return '请按轮次提供完整对阵树，例如 8+4+2+1 个节点'
  if (mode === 'roadmap' && notes.length > n + roadmapHeaders(drafts, cards).length)
    return '每个里程碑至多提供一个批注'
  if (drafts.some((d) => d.kind === 'connector')) return null
  const used = new Set([...reserved, ...drafts.map((d) => d.tempId)])
  for (let i = 0; i < n - 1; i++) {
    const target = mode === 'roadmap' ? i + 1 : (n + 1) / 2 + Math.floor(i / 2)
    let tempId = 'tmp-domain-' + i
    while (used.has(tempId)) tempId += '-edge'
    used.add(tempId)
    drafts.push({
      kind: 'connector',
      tempId,
      fromTempId: cards[i]!.tempId,
      toTempId: cards[target]!.tempId,
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      hasExplicitPosition: false,
      hasExplicitSize: false,
      style: {},
    })
  }
  return null
}
