/** editorial-poster:全幅照片/深色氛围海报,标题大字压在图片上,不做产品卡片。 */

import type { CanvasElement, ImageElement, ShapeElement, TextElement } from '../../shared/element'
import type { EditorialPosterSpec, SceneLayout } from './types'
import { estimateBlockHeight } from './measure'
import { typePreset } from './typography'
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
  style: ShapeElement['style'],
  shapeKind: ShapeElement['shapeKind'] = 'rectangle',
): ShapeElement {
  return {
    id: id('shape'),
    type: 'shape',
    shapeKind,
    position: { x, y },
    size: { width, height },
    text: '',
    style,
  }
}

function labeledShape(
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  style: ShapeElement['style'],
): ShapeElement {
  return { ...shape(x, y, width, height, style), text: content }
}

function image(
  x: number,
  y: number,
  width: number,
  height: number,
  source: EditorialPosterSpec['image'],
  treatment: NonNullable<EditorialPosterSpec['artDirection']>['imageTreatment'],
): ImageElement {
  return {
    id: id('image'),
    type: 'image',
    position: { x, y },
    size: { width, height },
    src: source?.url ?? '',
    ...(source?.alt === undefined ? {} : { alt: source.alt }),
    style: {
      fit: 'cover-top',
      borderRadius: 0,
      ...(treatment === undefined || treatment === 'none'
        ? {}
        : { filter: treatment === 'noir' ? 'grayscale' : treatment }),
    },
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
    Math.max(min, Math.ceil(estimateBlockHeight(textValue, width, fontSize) + 10)),
  )
}

export function layoutEditorialPoster(spec: EditorialPosterSpec): SceneLayout {
  const elements: CanvasElement[] = []
  const art = spec.artDirection ?? {}
  const accent = art.accent ?? '#2dd4bf'
  const background = art.background ?? '#071426'
  const textColor = art.text ?? '#ffffff'
  const muted = art.muted ?? '#94a3b8'
  const overlay = art.overlay ?? 'rgba(2, 8, 23, 0.44)'
  const type = typePreset(art.typography)

  if (spec.image !== undefined) {
    elements.push(image(40, 40, WIDTH - 80, HEIGHT - 80, spec.image, art.imageTreatment))
    elements.push(
      shape(40, 40, WIDTH - 80, HEIGHT - 80, {
        fill: overlay,
        stroke: 'rgba(2, 8, 23, 0)',
        strokeWidth: 0,
        borderRadius: 0,
      }),
    )
  } else {
    // 没有照片时用深色氛围底,绝不画“等待图片”的占位卡
    elements.push(
      shape(40, 40, WIDTH - 80, HEIGHT - 80, {
        fill: background,
        stroke: '#071426',
        strokeWidth: 0,
        borderRadius: 0,
      }),
      shape(
        700,
        40,
        460,
        460,
        {
          fill: 'rgba(13, 148, 136, 0.24)',
          stroke: 'rgba(13, 148, 136, 0)',
          strokeWidth: 0,
          borderRadius: 360,
        },
        'circle',
      ),
      shape(
        40,
        480,
        520,
        280,
        {
          fill: 'rgba(37, 99, 235, 0.22)',
          stroke: 'rgba(37, 99, 235, 0)',
          strokeWidth: 0,
          borderRadius: 350,
        },
        'circle',
      ),
    )
  }

  // 左侧强调条
  elements.push(
    shape(64, 88, 9, 64, {
      fill: accent,
      stroke: accent,
      strokeWidth: 0,
      borderRadius: 5,
    }),
  )

  if (spec.kicker !== undefined) {
    elements.push(
      text(92, 54, 760, 24, spec.kicker, {
        fontSize: 13,
        fontWeight: 700,
        color: accent,
        textAlign: 'left',
      }),
    )
  }

  const titleHeight = blockHeight(spec.title, 760, 72, 100, 240)
  elements.push(
    text(92, 84, 760, titleHeight, spec.title, {
      fontSize: 72,
      fontWeight: type.fontWeight,
      color: textColor,
      fontFamily: type.fontFamily,
      fontStyle: type.fontStyle,
      letterSpacing: type.letterSpacing,
      textTransform: type.textTransform,
      ...(type.textStroke === undefined ? {} : { textStroke: type.textStroke }),
      ...(type.textStrokeWidth === undefined ? {} : { textStrokeWidth: type.textStrokeWidth }),
      textShadow: type.textShadow,
      textAlign: 'left',
    }),
  )
  let cursor = 84 + titleHeight + 4

  if (spec.subtitle !== undefined) {
    const height = blockHeight(spec.subtitle, 720, 18, 28, 52)
    elements.push(
      text(92, cursor, 720, height, spec.subtitle, {
        fontSize: 18,
        color: textColor,
        fontFamily: type.fontFamily,
        textAlign: 'left',
      }),
    )
    cursor += height + 8
  }

  if (spec.badge !== undefined) {
    elements.push(
      labeledShape(
        92,
        cursor,
        Math.min(320, Math.max(120, spec.badge.length * 20 + 40)),
        40,
        spec.badge,
        {
          fill: 'rgba(13, 148, 136, 0.78)',
          stroke: '#5eead4',
          strokeWidth: 1.4,
          borderRadius: 20,
          fontSize: 15,
          fontWeight: 700,
          color: textColor,
          textAlign: 'center',
        },
      ),
    )
    cursor += 50
  }

  if (spec.intro !== undefined) {
    const height = blockHeight(spec.intro, 650, 14, 42, 84)
    elements.push(
      text(92, cursor, 650, height, spec.intro, {
        fontSize: 14,
        color: textColor,
        textAlign: 'left',
      }),
    )
    cursor += height + 8
  }

  const highlightTop = Math.max(cursor + 10, 548)
  ;(spec.highlights ?? []).forEach((highlight, index) => {
    elements.push(
      text(92, highlightTop + index * 30, 620, 26, `▸  ${highlight}`, {
        fontSize: 14,
        fontWeight: 600,
        color: textColor,
        textAlign: 'left',
      }),
    )
  })

  // 右下数据区:不使用参数卡,保持杂志海报的留白
  ;(spec.stats ?? []).forEach((item, index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = 760 + column * 196
    const y = 548 + row * 74
    elements.push(
      text(x, y, 184, 34, item.value, {
        fontSize: 26,
        fontWeight: 800,
        color: textColor,
        textAlign: 'left',
      }),
      text(x, y + 36, 184, 20, item.label, {
        fontSize: 11,
        color: muted,
        textAlign: 'left',
      }),
    )
  })

  const footer =
    spec.footer ?? (spec.image === undefined ? '暂无授权现场图 · 可上传官方图后重排' : undefined)
  if (footer !== undefined) {
    elements.push(
      text(64, 730, 1072, 20, footer, {
        fontSize: 11,
        color: muted,
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
