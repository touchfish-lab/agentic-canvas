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

function blockHeight(
  textValue: string,
  width: number,
  fontSize: number,
  min: number,
  max: number,
): number {
  return Math.min(
    max,
    Math.max(min, Math.ceil(estimateBlockHeight(textValue, width, fontSize) + 8)),
  )
}

export function layoutTimeline(spec: TimelineSpec): SceneLayout {
  const elements: CanvasElement[] = []
  if (spec.image !== undefined) {
    // 背景图 + 浅色遮罩,不改变时间线卡片的可读性
    elements.push(image(40, 40, WIDTH - 80, HEIGHT - 80, spec.image))
    elements.push(
      shape(40, 40, WIDTH - 80, HEIGHT - 80, '', {
        fill: 'rgba(248, 250, 252, 0.84)',
        stroke: 'rgba(248, 250, 252, 0)',
        strokeWidth: 0,
        borderRadius: 0,
      }),
    )
  }

  // 左侧时间轴卡片
  const cardX = 48
  const cardY = 96
  const cardW = 500
  const cardH = 640
  const innerX = cardX + 28
  const innerW = cardW - 56
  elements.push(
    shape(cardX, cardY, cardW, cardH, '', {
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      strokeWidth: 1.4,
      borderRadius: 20,
    }),
    text(innerX, cardY + 24, innerW, 28, spec.timelineLabel ?? '时间轴', {
      fontSize: 14,
      fontWeight: 700,
      color: '#334155',
      textAlign: 'left',
    }),
  )

  const eventTop = cardY + 76
  const events = spec.events
  const details = events.map((event) => blockHeight(event.detail, innerW - 38, 12, 28, 54))
  const eventHeights = details.map((detail) => 22 + detail + 10)
  const gap = Math.max(
    4,
    Math.floor(
      (cardH - 96 - eventHeights.reduce((a, b) => a + b, 0)) / Math.max(1, events.length - 1),
    ),
  )
  const lineTop = eventTop
  const lineBottom = eventTop + eventHeights.reduce((a, b) => a + b, 0) + gap * (events.length - 1)

  // 时间轴线
  elements.push(
    shape(innerX + 10, lineTop, 2, Math.max(0, lineBottom - lineTop), '', {
      fill: '#cbd5e1',
      stroke: '#cbd5e1',
      borderRadius: 1,
    }),
  )

  let cursor = eventTop
  events.forEach((event, index) => {
    const detailHeight = details[index] ?? 30
    const eventHeight = eventHeights[index] ?? 60
    const dotColor = index % 2 === 0 ? '#b7a33a' : '#8aa8a1'
    elements.push(
      text(innerX + 2, cursor + 2, 18, 20, '●', {
        fontSize: 14,
        color: dotColor,
        textAlign: 'center',
      }),
      text(
        innerX + 38,
        cursor,
        innerW - 38,
        22,
        event.title === undefined ? event.year : `${event.year} · ${event.title}`,
        {
          fontSize: 13,
          fontWeight: 700,
          color: '#1e293b',
          textAlign: 'left',
        },
      ),
      text(innerX + 38, cursor + 24, innerW - 38, detailHeight, event.detail, {
        fontSize: 12,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    cursor += eventHeight + gap
  })

  // 右侧标题（有背景图浅色遮罩时固定深墨色，无背景图时省略 color 自适应浅/深画布主题）
  const hasLightBackdrop = spec.image !== undefined
  let right = 604
  elements.push(
    shape(604, 96, 8, 46, '', { fill: '#0f766e', stroke: '#0f766e', borderRadius: 4 }),
    text(628, 88, 520, 58, spec.title, {
      fontSize: 36,
      fontWeight: 700,
      ...(hasLightBackdrop ? { color: '#0f172a' } : {}),
      textAlign: 'left',
    }),
  )
  if (spec.subtitle !== undefined) {
    elements.push(
      text(628, 148, 520, 28, spec.subtitle, {
        fontSize: 15,
        ...(hasLightBackdrop ? { color: '#64748b' } : { opacity: 0.76 }),
        textAlign: 'left',
      }),
    )
    right = 184
  } else {
    right = 160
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
    const introHeight = blockHeight(spec.intro, 520, 12, 38, 72)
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
    const height = blockHeight(highlight, 488, 13, 36, 52)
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
        Math.max(
          blockHeight(item.label, 180, 12, 24, 40),
          blockHeight(item.value, 300, 12, 24, 40),
        ) + 4,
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
    const height = blockHeight(`适合人群：${spec.suitableFor}`, 520, 12, 24, 44)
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
    const height = blockHeight(spec.conclusion, 520, 13, 28, 50)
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
      text(628, Math.max(right + 8, 742), 520, 24, spec.note, {
        fontSize: 11,
        color: '#94a3b8',
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
