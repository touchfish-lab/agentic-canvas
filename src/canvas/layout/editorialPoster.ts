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
  const align = art.composition ?? 'left'
  const split = align === 'split'
  const textAlign = split ? 'left' : align
  const contentX = split ? 64 : align === 'right' ? 360 : 92
  const contentW = split ? 500 : align === 'center' ? 1016 : 760
  const statsBaseX = split ? 64 : 760
  const statsWidth = split ? 220 : 184
  const textFill = art.titleFill === 'solid' ? undefined : art.titleFill

  if (spec.image !== undefined) {
    if (split) {
      // 左文右图:左栏用实色背景,右栏放照片;比全幅遮罩更像杂志版式
      elements.push(
        shape(40, 40, 560, HEIGHT - 80, {
          fill: background,
          stroke: background,
          strokeWidth: 0,
          borderRadius: 0,
        }),
        image(600, 40, 560, HEIGHT - 80, spec.image, art.imageTreatment),
        shape(596, 40, 4, HEIGHT - 80, {
          fill: accent,
          stroke: accent,
          strokeWidth: 0,
          borderRadius: 0,
        }),
      )
    } else {
      elements.push(image(40, 40, WIDTH - 80, HEIGHT - 80, spec.image, art.imageTreatment))
      elements.push(
        shape(40, 40, WIDTH - 80, HEIGHT - 80, {
          fill: overlay,
          stroke: 'rgba(2, 8, 23, 0)',
          strokeWidth: 0,
          borderRadius: 0,
        }),
      )
    }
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

  // 强调条:左对齐用竖条,居中用短横线
  elements.push(
    align === 'center'
      ? shape(92, 88, 120, 4, {
          fill: accent,
          stroke: accent,
          strokeWidth: 0,
          borderRadius: 2,
        })
      : split
        ? shape(64, 88, 72, 4, {
            fill: accent,
            stroke: accent,
            strokeWidth: 0,
            borderRadius: 2,
          })
        : shape(64, 88, 9, 64, {
            fill: accent,
            stroke: accent,
            strokeWidth: 0,
            borderRadius: 5,
          }),
  )

  if (spec.kicker !== undefined) {
    elements.push(
      text(contentX, 54, contentW, 24, spec.kicker, {
        fontSize: 13,
        fontWeight: 700,
        color: accent,
        textAlign: textAlign,
      }),
    )
  }

  const titleFont = split ? 64 : align === 'center' ? 88 : 72
  const titleY = split ? 84 : align === 'center' ? 106 : 84
  const titleHeight = blockHeight(spec.title, contentW, titleFont, 100, 260)
  const titleStroke = textFill === undefined ? type.textStroke : 'rgba(255, 249, 220, 0.5)'
  const titleStrokeWidth = textFill === undefined ? type.textStrokeWidth : 1
  elements.push(
    text(contentX, titleY, contentW, titleHeight, spec.title, {
      fontSize: titleFont,
      fontWeight: type.fontWeight,
      color: textColor,
      fontFamily: type.fontFamily,
      fontStyle: type.fontStyle,
      letterSpacing: type.letterSpacing,
      textTransform: type.textTransform,
      ...(titleStroke === undefined ? {} : { textStroke: titleStroke }),
      ...(titleStrokeWidth === undefined ? {} : { textStrokeWidth: titleStrokeWidth }),
      textShadow: type.textShadow,
      ...(textFill === undefined ? {} : { textFill }),
      textAlign: textAlign,
    }),
  )
  let cursor = titleY + titleHeight + 4

  if (spec.subtitle !== undefined) {
    const height = blockHeight(spec.subtitle, contentW, 18, 28, 52)
    elements.push(
      text(contentX, cursor, contentW, height, spec.subtitle, {
        fontSize: 18,
        color: textColor,
        fontFamily: type.fontFamily,
        textAlign: textAlign,
      }),
    )
    cursor += height + 8
  }

  if (spec.badge !== undefined) {
    const badgeWidth = Math.min(320, Math.max(120, spec.badge.length * 20 + 40))
    const badgeX = split
      ? 64
      : align === 'center'
        ? 92 + (1016 - badgeWidth) / 2
        : align === 'right'
          ? 1120 - badgeWidth
          : 92
    elements.push(
      labeledShape(badgeX, cursor, badgeWidth, 34, spec.badge, {
        fill: 'rgba(2, 8, 23, 0.42)',
        stroke: accent,
        strokeWidth: 1.2,
        borderRadius: 2,
        fontSize: 13,
        fontWeight: 700,
        color: textColor,
        textAlign: 'center',
      }),
    )
    cursor += 40
  }

  if (spec.intro !== undefined) {
    const height = blockHeight(spec.intro, contentW, 14, 42, 84)
    elements.push(
      text(contentX, cursor, contentW, height, spec.intro, {
        fontSize: 14,
        color: textColor,
        textAlign: textAlign,
      }),
    )
    cursor += height + 8
  }

  const highlightTop = Math.max(cursor + 10, split ? 500 : 548)
  ;(spec.highlights ?? []).forEach((highlight, index) => {
    elements.push(
      text(split ? 64 : 92, highlightTop + index * 30, split ? 500 : 620, 26, `▸  ${highlight}`, {
        fontSize: 14,
        fontWeight: 600,
        color: textColor,
        textAlign: 'left',
      }),
    )
  })

  // 右下数据区:不使用参数卡,保持杂志海报的留白
  if ((spec.stats ?? []).length > 0) {
    elements.push(
      shape(split ? 64 : 760, split ? 600 : 540, split ? 500 : 358, 1, {
        fill: accent,
        stroke: accent,
        strokeWidth: 0,
        borderRadius: 0,
      }),
    )
  }
  ;(spec.stats ?? []).forEach((item, index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = statsBaseX + column * (split ? 236 : 196)
    const y = split ? 612 + row * 54 : 548 + row * 74
    elements.push(
      text(x, y, statsWidth, split ? 30 : 40, item.value, {
        fontSize: split ? 24 : 30,
        fontWeight: 800,
        color: textColor,
        textAlign: 'left',
      }),
      text(x, y + (split ? 30 : 42), statsWidth, 18, item.label, {
        fontSize: split ? 10 : 12,
        color: muted,
        textAlign: 'left',
      }),
    )
  })

  const footer =
    spec.footer ?? (spec.image === undefined ? '暂无授权现场图 · 可上传官方图后重排' : undefined)
  if (footer !== undefined) {
    elements.push(
      text(64, 730, split ? 500 : 1072, 20, footer, {
        fontSize: 11,
        color: muted,
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
