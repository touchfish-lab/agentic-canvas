/** timeline:左侧时间轴卡片 + 右侧标题/亮点/参数,避免时间线被硬塞进产品海报。 */

import type { CanvasElement, ImageElement, ShapeElement, TextElement } from '../../shared/element'
import type { SceneLayout, TimelineSpec } from './types'
import { estimateBlockHeight } from './measure'
import { createId } from '../../shared/id'

const WIDTH = 1200
const HEIGHT = 800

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
  kind: ShapeElement['shapeKind'] = 'rectangle',
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind: kind,
    position: { x, y },
    size: { width, height },
    text: content,
    style,
  }
}

function image(
  x: number,
  y: number,
  width: number,
  height: number,
  source: NonNullable<TimelineSpec['image']>,
): ImageElement {
  return {
    id: id('image'),
    type: 'image',
    position: { x, y },
    size: { width, height },
    src: source.url,
    ...(source.alt === undefined ? {} : { alt: source.alt }),
    style: { fit: 'cover', borderRadius: 0 },
  }
}

function blockHeight(textValue: string, width: number, fontSize: number, min: number): number {
  return Math.max(min, Math.ceil(estimateBlockHeight(textValue, width - 20, fontSize) + 12))
}

/** 纯分期时间线按相邻阶段分栏，保留原始顺序和不等长的阶段边界。 */
function phaseTimeline(spec: TimelineSpec): SceneLayout | undefined {
  if (
    spec.image ||
    spec.badge ||
    spec.timelineLabel ||
    spec.intro ||
    spec.highlights?.length ||
    spec.specs?.length ||
    spec.suitableFor ||
    spec.conclusion
  )
    return
  const groups: { phase: string; events: TimelineSpec['events'][number][] }[] = []
  for (const event of spec.events) {
    if (!event.phase) return
    if (event.phase !== groups.at(-1)?.phase) groups.push({ phase: event.phase, events: [] })
    groups.at(-1)!.events.push(event)
  }
  if (groups.length < 2) return
  const width = Math.max(WIDTH, groups.length * 370 + 80)
  const contentWidth = width - 96
  const column = (contentWidth + 20) / groups.length - 20
  const titleHeight = blockHeight(spec.title, contentWidth, 30, 54)
  const elements: CanvasElement[] = [
    text(48, 40, contentWidth, titleHeight, spec.title, {
      fontSize: 30,
      fontWeight: 700,
      textAlign: 'left',
    }),
  ]
  let top = 40 + titleHeight
  if (spec.subtitle) {
    const height = blockHeight(spec.subtitle, contentWidth, 16, 32)
    elements.push(
      text(48, top, contentWidth, height, spec.subtitle, {
        fontSize: 16,
        opacity: 0.78,
        textAlign: 'left',
      }),
    )
    top += height
  }
  top += 30
  const colors = ['#166960', '#385B92', '#69518D', '#984A34']
  const heading = Math.max(...groups.map((group) => blockHeight(group.phase, column - 32, 19, 60)))
  let bottom = top
  groups.forEach(({ phase, events }, i) => {
    const x = 48 + i * (column + 20)
    const color = colors[i % colors.length]!
    elements.push(
      shape(x, top, column, heading, phase, {
        fill: color,
        stroke: color,
        color: '#ffffff',
        fontSize: 19,
        fontWeight: 700,
        borderRadius: 10,
        textAlign: 'center',
      }),
    )
    let y = top + heading + 12
    for (const event of events) {
      const title = event.title ? event.year + ' · ' + event.title : event.year
      const h = blockHeight(title, column - 32, 17, 34)
      const detail = blockHeight(event.detail, column - 32, 15, 36)
      elements.push(
        shape(x, y, column, h + detail + 24, '', {
          fill: '#F8FAFC',
          stroke: '#D4DFE8',
          borderRadius: 10,
          strokeWidth: 1,
        }),
        text(x + 16, y + 12, column - 32, h, title, {
          fontSize: 17,
          fontWeight: 700,
          color,
          textAlign: 'left',
        }),
        text(x + 16, y + 12 + h, column - 32, detail, event.detail, {
          fontSize: 15,
          color: '#334858',
          textAlign: 'left',
        }),
      )
      y += h + detail + 36
    }
    bottom = Math.max(bottom, y)
  })
  if (spec.note) {
    const height = blockHeight(spec.note, contentWidth, 14, 32)
    elements.push(
      text(48, bottom, contentWidth, height, spec.note, {
        fontSize: 14,
        opacity: 0.78,
        textAlign: 'left',
      }),
    )
    bottom += height
  }
  return { elements, width, height: bottom + 40 }
}

export function layoutTimeline(spec: TimelineSpec): SceneLayout {
  const phased = phaseTimeline(spec)
  if (phased) return phased
  const elements: CanvasElement[] = []
  // 左侧时间轴卡片
  const cardX = 48
  const cardY = 96
  const cardW = 500
  const innerX = cardX + 28
  const innerW = cardW - 56
  const headingHeight = blockHeight(spec.timelineLabel ?? '时间轴', innerW, 14, 28)
  const eventTop = cardY + 48 + headingHeight
  const events = spec.events
  const titles = events.map((event) =>
    event.title === undefined ? event.year : `${event.year} · ${event.title}`,
  )
  const titleHeights = titles.map((title) => blockHeight(title, innerW - 38, 13, 22))
  const details = events.map((event) => blockHeight(event.detail, innerW - 38, 12, 28))
  const phaseHeights = events.map((event, i) =>
    event.phase && event.phase !== events[i - 1]?.phase
      ? blockHeight(event.phase, innerW - 38, 15, 32) + 8
      : 0,
  )
  const eventHeights = events.map(
    (_, index) => titleHeights[index]! + details[index]! + 10 + phaseHeights[index]!,
  )
  const gap = 18
  const cardH = Math.max(
    640,
    eventTop - cardY + 24 + eventHeights.reduce((a, b) => a + b, 0) + gap * (events.length - 1),
  )
  elements.push(
    shape(cardX, cardY, cardW, cardH, '', {
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      strokeWidth: 1.4,
      borderRadius: 20,
    }),
    text(innerX, cardY + 24, innerW, headingHeight, spec.timelineLabel ?? '时间轴', {
      fontSize: 14,
      fontWeight: 700,
      color: '#334155',
      textAlign: 'left',
    }),
  )
  const colors = ['#176b78', '#6c529e', '#b45134']
  let cursor = eventTop
  let phaseIndex = -1
  events.forEach((event, index) => {
    const detailHeight = details[index]!
    const titleHeight = titleHeights[index]!
    const eventHeight = eventHeights[index]!
    const start = cursor
    const phaseHeight = phaseHeights[index]!
    if (phaseHeight) phaseIndex++
    const dotColor = event.phase ? colors[phaseIndex % colors.length]! : '#52778d'
    const continues = index + 1 < events.length && events[index + 1]?.phase === event.phase
    elements.push(
      shape(innerX + 10, start, 3, eventHeight + (continues ? gap : 0), '', {
        fill: dotColor,
        stroke: dotColor,
        borderRadius: 1,
      }),
    )
    if (event.phase && phaseHeight) {
      elements.push(
        text(innerX + 38, start, innerW - 38, phaseHeight - 8, event.phase, {
          fontSize: 15,
          fontWeight: 700,
          color: dotColor,
          textAlign: 'left',
        }),
      )
      cursor += phaseHeight
    }
    elements.push(
      text(innerX - 7, cursor + 2, 36, 24, '●', {
        fontSize: 14,
        color: dotColor,
        textAlign: 'center',
      }),
      text(innerX + 38, cursor, innerW - 38, titleHeight, titles[index] ?? event.year, {
        fontSize: 13,
        fontWeight: 700,
        color: '#1e293b',
        textAlign: 'left',
      }),
      text(innerX + 38, cursor + titleHeight + 2, innerW - 38, detailHeight, event.detail, {
        fontSize: 12,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    cursor = start + eventHeight + gap
  })

  // 右侧标题（有背景图浅色遮罩时固定深墨色，无背景图时省略 color 自适应浅/深画布主题）
  const hasLightBackdrop = spec.image !== undefined
  const titleY = 88
  const titleHeight = blockHeight(spec.title, 520, 36, 58)
  let right = titleY + titleHeight + 14
  elements.push(
    shape(604, 96, 8, 46, '', { fill: '#0f766e', stroke: '#0f766e', borderRadius: 4 }),
    text(628, titleY, 520, titleHeight, spec.title, {
      fontSize: 36,
      fontWeight: 700,
      ...(hasLightBackdrop ? { color: '#0f172a' } : {}),
      textAlign: 'left',
    }),
  )
  if (spec.subtitle !== undefined) {
    const subtitleHeight = blockHeight(spec.subtitle, 520, 15, 28)
    elements.push(
      text(628, right - 6, 520, subtitleHeight, spec.subtitle, {
        fontSize: 15,
        ...(hasLightBackdrop ? { color: '#64748b' } : { opacity: 0.76 }),
        textAlign: 'left',
      }),
    )
    right += subtitleHeight + 6
  }
  if (spec.badge !== undefined) {
    elements.push(
      shape(628, right, Math.min(260, Math.max(100, spec.badge.length * 18 + 40)), 42, spec.badge, {
        fill: '#ccfbf1',
        stroke: '#0f766e',
        strokeWidth: 1.5,
        borderRadius: 21,
        fontSize: 16,
        fontWeight: 700,
        color: '#115e59',
        textAlign: 'center',
      }),
    )
    right += 54
  }
  if (spec.intro !== undefined) {
    const introHeight = blockHeight(spec.intro, 520, 12, 38)
    elements.push(
      text(628, right, 520, introHeight, spec.intro, {
        fontSize: 12,
        ...(hasLightBackdrop ? { color: '#475569' } : { opacity: 0.82 }),
        textAlign: 'left',
      }),
    )
    right += introHeight + 10
  }

  // 亮点 chips
  ;(spec.highlights ?? []).forEach((highlight, index) => {
    const height = blockHeight(highlight, 488, 13, 36)
    elements.push(
      shape(628, right, 520, height, highlight, {
        fill: index % 2 === 0 ? '#f0fdfa' : '#eff6ff',
        stroke: index % 2 === 0 ? '#5eead4' : '#93c5fd',
        strokeWidth: 1.3,
        borderRadius: 20,
        fontSize: 13,
        fontWeight: 600,
        color: '#0f172a',
        textAlign: 'center',
      }),
    )
    right += height + 8
  })

  // 参数卡
  if (spec.specs !== undefined && spec.specs.length > 0) {
    const rows = spec.specs.map(
      (item) =>
        Math.max(blockHeight(item.label, 180, 12, 24), blockHeight(item.value, 300, 12, 24)) + 4,
    )
    const cardHeight = 36 + rows.reduce((a, b) => a + b, 0) + 8
    elements.push(
      shape(628, right, 520, cardHeight, '', {
        fill: '#ffffff',
        stroke: '#cbd5e1',
        strokeWidth: 1.3,
        borderRadius: 14,
      }),
      text(648, right + 12, 480, 22, '参数速览', {
        fontSize: 13,
        fontWeight: 700,
        color: '#0f172a',
        textAlign: 'left',
      }),
    )
    let rowY = right + 40
    spec.specs.forEach((item, index) => {
      const rowHeight = rows[index] ?? 28
      elements.push(
        text(648, rowY, 180, rowHeight, item.label, {
          fontSize: 12,
          color: '#64748b',
          textAlign: 'left',
        }),
        text(828, rowY, 300, rowHeight, item.value, {
          fontSize: 12,
          fontWeight: 600,
          color: '#1e293b',
          textAlign: 'right',
        }),
      )
      rowY += rowHeight
    })
    right += cardHeight + 10
  }

  if (spec.suitableFor !== undefined) {
    const height = blockHeight(`适合人群：${spec.suitableFor}`, 520, 12, 24)
    elements.push(
      text(628, right, 520, height, `适合人群：${spec.suitableFor}`, {
        fontSize: 12,
        ...(hasLightBackdrop ? { color: '#475569' } : { opacity: 0.82 }),
        textAlign: 'left',
      }),
    )
    right += height + 2
  }
  if (spec.conclusion !== undefined) {
    const height = blockHeight(spec.conclusion, 520, 13, 28)
    elements.push(
      text(628, right, 520, height, spec.conclusion, {
        fontSize: 13,
        fontWeight: 700,
        color: '#0f766e',
        textAlign: 'left',
      }),
    )
    right += height
  }
  if (spec.note !== undefined) {
    elements.push(
      text(628, Math.max(right + 8, 742), 520, blockHeight(spec.note, 520, 13, 24), spec.note, {
        fontSize: 13,
        color: '#64748b',
        textAlign: 'left',
      }),
    )
  }

  const contentBottom = Math.max(
    ...elements.map((element) => element.position.y + element.size.height),
  )
  // 背景上下各内缩 40px。取整前需预留完整下边距，避免时间轴卡片部分伸出遮罩。
  const inset = 40
  const height = Math.max(HEIGHT, Math.ceil((contentBottom + (spec.image ? inset : 32)) / 40) * 40)
  if (spec.image !== undefined) {
    // 背景图与遮罩在节点下方铺满扩展后的场景尺寸。
    elements.unshift(
      image(inset, inset, WIDTH - 2 * inset, height - 2 * inset, spec.image),
      shape(inset, inset, WIDTH - 2 * inset, height - 2 * inset, '', {
        fill: 'rgba(248, 250, 252, 0.84)',
        stroke: 'rgba(248, 250, 252, 0)',
        strokeWidth: 0,
        borderRadius: 0,
      }),
    )
  }
  return { elements, width: WIDTH, height }
}
