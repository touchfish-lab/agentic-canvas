import type { MutableLayoutDraft } from '../../tools/builtin/create-elements-layout'

export const palette = {
  neutral: { fill: '#F8F8F5', color: '#273742', stroke: '#BFC9CD' },
  primary: { fill: '#DFEDF7', color: '#163F60', stroke: '#46789A' },
  secondary: { fill: '#EEEAF7', color: '#493868', stroke: '#998AB8' },
  risk: { fill: '#FFF1D8', color: '#704009', stroke: '#CF9437' },
  success: { fill: '#DFF3EA', color: '#12523F', stroke: '#368269' },
}
export const emphasis = { stroke: '#147560', strokeWidth: 2.5 }

function luminance(value: string) {
  if (typeof value !== 'string') return
  const hex = value.match(/^#([a-f\d]{3}|[a-f\d]{6})$/i)?.[1]
  const rgb = hex
    ? (hex.length === 3
        ? hex
            .split('')
            .map((x) => x + x)
            .join('')
        : hex
      )
        .match(/../g)
        ?.map((p) => parseInt(p, 16))
    : value
        .match(/^rgb\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)\s*\)$/i)
        ?.slice(1)
        .map(Number)
  if (!rgb) return
  return rgb.reduce((acc, x, i) => {
    const v = x / 255
    return (
      acc + [0.2126, 0.7152, 0.0722][i]! * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    )
  }, 0)
}
export function readableInk(fill: string, color: string) {
  const bg = luminance(fill),
    fg = luminance(color)
  if (
    bg === undefined ||
    fg === undefined ||
    (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5
  )
    return color
  return bg > 0.179 ? '#000000' : '#ffffff'
}

export type DomainLayout = 'bracket' | 'swimlane' | 'roadmap'
export function isDomain(value: unknown): value is DomainLayout {
  return value === 'bracket' || value === 'swimlane' || value === 'roadmap'
}

// 输入口径：晋级树按轮列出；泳道首行是阶段，随后每行是行头和全部单元格；路线图按时间列出。
export function domainLayout(mode: DomainLayout, drafts: readonly MutableLayoutDraft[]) {
  const cards = drafts.filter((d) => d.kind === 'shape')
  const notes = drafts.filter((d) => d.kind === 'text')
  const cells = mode === 'bracket' ? cards : [...cards, ...notes]
  const width = Math.max(168, ...cells.map((c) => c.size.width))
  const height = Math.max(72, ...cells.map((c) => c.size.height))
  const gap = mode === 'bracket' ? 96 : 40
  const place = (d: MutableLayoutDraft, col: number, row: number, tone: keyof typeof palette) => {
    d.size = { width, height }
    d.position = { x: 48 + col * (width + gap), y: 64 + row * (height + 36) }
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
    cards.forEach((d, i) => place(d, i, 1, 'primary'))
    notes.forEach((d, i) => place(d, i, i % 2 ? 2 : 0, i % 2 ? 'risk' : 'neutral'))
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
  for (const edge of drafts.filter((d) => d.kind === 'connector')) {
    edge.fromAnchor ??= 'right'
    edge.toAnchor ??= 'left'
    edge.style.stroke ??= '#617E8C'
    edge.style.arrowEnd ??= mode === 'roadmap'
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
    return !notes.length || n % (notes.length + 1) !== 0
      ? '泳道需要阶段列头，每行按行头和全部阶段提供卡片'
      : null
  if (mode === 'bracket' && (!Number.isInteger(Math.log2(n + 1)) || n < 3))
    return '请按轮次提供完整对阵树，例如 8+4+2+1 个节点'
  if (mode === 'roadmap' && notes.length > n) return '每个里程碑至多提供一个批注'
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
