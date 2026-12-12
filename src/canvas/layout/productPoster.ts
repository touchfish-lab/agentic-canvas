/** 已下线：不再对模型与界面暴露，保留备用。 */
/** product-poster:产品图主视觉 + 价格/卖点/参数卡,避免继续做参数表式思维导图。 */

import type { CanvasElement, ImageElement, ShapeElement, TextElement } from '../../shared/element'
import type { ProductPosterSpec, SceneLayout } from './types'
import { estimateBlockHeight } from './measure'
import { createId } from '../../shared/id'

const WIDTH = 1200
const HEIGHT = 800

function blockHeight(
  text: string,
  width: number,
  fontSize: number,
  min: number,
  max: number,
): number {
  return Math.min(max, Math.max(min, Math.ceil(estimateBlockHeight(text, width, fontSize) + 10)))
}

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
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind: 'rectangle',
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
  source: ProductPosterSpec['image'],
): ImageElement {
  return {
    id: id('image'),
    type: 'image',
    position: { x, y },
    size: { width, height },
    src: source?.url ?? '',
    ...(source?.alt === undefined ? {} : { alt: source.alt }),
    style: { fit: 'cover', borderRadius: 18 },
  }
}

export function layoutProductPoster(spec: ProductPosterSpec): SceneLayout {
  const elements: CanvasElement[] = []
  const accent = '#0f766e'

  // 左：主视觉
  elements.push(
    shape(48, 112, 516, 576, '', {
      fill: '#f8fafc',
      stroke: '#cbd5e1',
      strokeWidth: 1.5,
      borderRadius: 22,
    }),
  )
  if (spec.image === undefined) {
    elements.push(
      shape(64, 128, 484, 544, '产品主图\n（等待真实图片）', {
        fill: '#eef2f6',
        stroke: '#94a3b8',
        strokeWidth: 1.5,
        borderRadius: 16,
        fontSize: 16,
        color: '#64748b',
        textAlign: 'center',
      }),
    )
  } else {
    elements.push(image(64, 128, 484, 544, spec.image))
  }

  // 右：品牌/定位(按文本高度堆叠,避免固定 y 相互挤压)
  let cursor = 88
  const titleHeight = blockHeight(spec.title, 520, 34, 54, 82)
  elements.push(
    shape(600, cursor + 8, 8, 40, '', { fill: accent, stroke: accent, borderRadius: 4 }),
    text(624, cursor, 520, titleHeight, spec.title, {
      fontSize: 34,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'left',
    }),
  )
  cursor += titleHeight + 2

  if (spec.subtitle !== undefined) {
    const subtitleHeight = blockHeight(spec.subtitle, 520, 15, 26, 48)
    elements.push(
      text(624, cursor, 520, subtitleHeight, spec.subtitle, {
        fontSize: 15,
        color: '#64748b',
        textAlign: 'left',
      }),
    )
    cursor += subtitleHeight + 6
  }

  if (spec.price !== undefined) {
    elements.push(
      shape(
        624,
        cursor,
        Math.min(300, Math.max(120, spec.price.length * 18 + 40)),
        42,
        spec.price,
        {
          fill: '#ccfbf1',
          stroke: '#0f766e',
          strokeWidth: 1.5,
          borderRadius: 21,
          fontSize: 16,
          fontWeight: 700,
          color: '#115e59',
          textAlign: 'center',
        },
      ),
    )
    cursor += 52
  }

  if (spec.intro !== undefined) {
    const introHeight = blockHeight(spec.intro, 520, 14, 48, 82)
    elements.push(
      text(624, cursor, 520, introHeight, spec.intro, {
        fontSize: 14,
        color: '#334155',
        textAlign: 'left',
      }),
    )
    cursor += introHeight + 8
  }

  // 卖点 chips:每个 chip 自己测量高度
  let chipTop = cursor
  const chipHeights: number[] = []
  spec.branches.forEach((branch, index) => {
    const content =
      branch.detail === undefined ? branch.label : `${branch.label} · ${branch.detail}`
    const chipHeight = blockHeight(content, 488, 13, 40, 64)
    chipHeights.push(chipHeight)
    elements.push(
      shape(624, chipTop, 520, chipHeight, content, {
        fill: index % 2 === 0 ? '#f0fdfa' : '#eff6ff',
        stroke: index % 2 === 0 ? '#5eead4' : '#93c5fd',
        strokeWidth: 1.4,
        borderRadius: 20,
        fontSize: 13,
        fontWeight: 600,
        color: '#0f172a',
        textAlign: 'left',
      }),
    )
    chipTop += chipHeight + 8
  })

  // 参数卡
  const cardTop = chipTop + 8
  const specRows = spec.specs.map((item) => {
    const labelHeight = blockHeight(item.label, 130, 12, 22, 38)
    const valueHeight = blockHeight(item.value, 330, 12, 22, 38)
    return Math.max(labelHeight, valueHeight) + 4
  })
  const cardHeight = 38 + specRows.reduce((sum, height) => sum + height, 0) + 8
  elements.push(
    shape(624, cardTop, 520, cardHeight, '', {
      fill: '#ffffff',
      stroke: '#cbd5e1',
      strokeWidth: 1.3,
      borderRadius: 14,
    }),
    text(644, cardTop + 12, 480, 22, '参数速览', {
      fontSize: 13,
      fontWeight: 700,
      color: '#0f172a',
      textAlign: 'left',
    }),
  )
  let specCursor = cardTop + 40
  spec.specs.forEach((item, index) => {
    const rowHeight = specRows[index] ?? 26
    elements.push(
      text(644, specCursor, 140, rowHeight, item.label, {
        fontSize: 12,
        color: '#64748b',
        textAlign: 'left',
      }),
      text(784, specCursor, 340, rowHeight, item.value, {
        fontSize: 12,
        fontWeight: 600,
        color: '#1e293b',
        textAlign: 'right',
      }),
    )
    specCursor += rowHeight
  })

  // 底部结论 / 适合人群:接在参数卡之后
  let bottom = cardTop + cardHeight + 8
  if (spec.suitableFor !== undefined) {
    const suitableHeight = blockHeight(`适合人群：${spec.suitableFor}`, 520, 12, 24, 44)
    elements.push(
      text(624, bottom, 520, suitableHeight, `适合人群：${spec.suitableFor}`, {
        fontSize: 12,
        color: '#475569',
        textAlign: 'left',
      }),
    )
    bottom += suitableHeight + 2
  }
  if (spec.conclusion !== undefined) {
    const conclusionHeight = blockHeight(spec.conclusion, 520, 14, 28, 54)
    elements.push(
      text(624, bottom, 520, conclusionHeight, spec.conclusion, {
        fontSize: 14,
        fontWeight: 700,
        color: accent,
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
