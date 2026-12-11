/** 已下线：不再对模型与界面暴露，保留备用。 */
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
  const bottom = align === 'bottom'
  const textAlign = split || bottom ? 'left' : align
  const contentX = split ? 64 : bottom ? 92 : align === 'right' ? 360 : 92
  const contentW = split ? 500 : bottom ? 700 : align === 'center' ? 1016 : 760
  const statsBaseX = split ? 64 : bottom ? 820 : 760
  const statsWidth = split ? 220 : bottom ? 150 : 184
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
      if (bottom) {
        elements.push(
          shape(40, 330, WIDTH - 80, 430, {
            fill: 'rgba(2, 8, 23, 0.58)',
            stroke: 'rgba(2, 8, 23, 0)',
            strokeWidth: 0,
            borderRadius: 0,
          }),
        )
      }
    }
  } else {
    // 无图不是“占位卡”:用细网格/同心描边环/角标组一张可读的图形海报
    elements.push(
      shape(40, 40, WIDTH - 80, HEIGHT - 80, {
        fill: background,
        stroke: background,
        strokeWidth: 0,
        borderRadius: 0,
      }),
    )
    // 右侧垂直标尺,与同心环保持不重叠
    for (const x of [700, 724, 748]) {
      elements.push(
        shape(x, 64, 1, 672, {
          fill: 'rgba(94, 234, 212, 0.22)',
          stroke: 'rgba(94, 234, 212, 0)',
          strokeWidth: 0,
          borderRadius: 0,
        }),
      )
    }
    // 同心描边环:彼此完全包含,store 的图形重叠校验允许
    for (const [x, y, size, opacity] of [
      [790, 70, 360, 0.24],
      [850, 130, 240, 0.32],
      [910, 190, 120, 0.42],
    ] as const) {
      elements.push(
        shape(
          x,
          y,
          size,
          size,
          {
            fill: 'rgba(0, 0, 0, 0)',
            stroke: `rgba(94, 234, 212, ${opacity})`,
            strokeWidth: 1.2,
            borderRadius: 0,
          },
          'circle',
        ),
      )
    }
    // 四角标记:拆成不重叠的横/竖短线
    for (const [x, y, hx, vy] of [
      [48, 48, 1, 1],
      [WIDTH - 48, 48, -1, 1],
      [48, HEIGHT - 48, 1, -1],
      [WIDTH - 48, HEIGHT - 48, -1, -1],
    ] as const) {
      elements.push(
        shape(hx > 0 ? x : x - 30, y, 30, 2, {
          fill: 'rgba(94, 234, 212, 0.58)',
          stroke: 'rgba(94, 234, 212, 0)',
          strokeWidth: 0,
          borderRadius: 0,
        }),
        shape(hx > 0 ? x : x - 2, vy > 0 ? y + 2 : y - 30, 2, 28, {
          fill: 'rgba(94, 234, 212, 0.58)',
          stroke: 'rgba(94, 234, 212, 0)',
          strokeWidth: 0,
          borderRadius: 0,
        }),
      )
    }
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
        : bottom
          ? shape(92, 448, 96, 4, {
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

  const titleFont = split ? 64 : bottom ? 68 : align === 'center' ? 88 : 72
  const titleY = split ? 84 : bottom ? 470 : align === 'center' ? 106 : 84
  const titleHeight = blockHeight(spec.title, contentW, titleFont, 100, bottom ? 200 : 260)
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
      : bottom
        ? 92
        : align === 'center'
          ? 92 + (1016 - badgeWidth) / 2
          : align === 'right'
            ? 1120 - badgeWidth
            : 92
    elements.push(
      shape(badgeX, cursor, badgeWidth, 34, {
        fill: 'rgba(2, 8, 23, 0.42)',
        stroke: accent,
        strokeWidth: 1.2,
        borderRadius: 2,
      }),
      text(badgeX, cursor, badgeWidth, 34, spec.badge, {
        fontSize: 13,
        fontWeight: 700,
        fontFamily: type.fontFamily,
        color: textColor,
        textAlign: 'center',
        textShadow: 'auto',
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

  const highlightTop = bottom ? 246 : Math.max(cursor + 10, split ? 500 : 548)
  ;(spec.highlights ?? []).forEach((highlight, index) => {
    elements.push(
      text(
        split ? 64 : 92,
        highlightTop + index * 30,
        split ? 500 : bottom ? 700 : 620,
        26,
        `▸  ${highlight}`,
        {
          fontSize: 14,
          fontWeight: 600,
          color: textColor,
          textAlign: 'left',
        },
      ),
    )
  })

  // 右下数据区:不使用参数卡,保持杂志海报的留白
  if ((spec.stats ?? []).length > 0) {
    elements.push(
      shape(
        bottom ? 820 : split ? 64 : 760,
        bottom ? 338 : split ? 600 : 540,
        bottom ? 300 : split ? 500 : 358,
        1,
        {
          fill: accent,
          stroke: accent,
          strokeWidth: 0,
          borderRadius: 0,
        },
      ),
    )
  }
  ;(spec.stats ?? []).forEach((item, index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    const x = statsBaseX + column * (bottom ? 164 : split ? 236 : 196)
    const y = bottom ? 352 + row * 70 : split ? 612 + row * 54 : 548 + row * 74
    elements.push(
      text(x, y, statsWidth, bottom ? 34 : split ? 30 : 40, item.value, {
        fontSize: bottom ? 26 : split ? 24 : 30,
        fontWeight: 800,
        color: textColor,
        textAlign: 'left',
      }),
      text(x, y + (bottom ? 36 : split ? 30 : 42), statsWidth, 18, item.label, {
        fontSize: bottom ? 11 : split ? 10 : 12,
        color: muted,
        textAlign: 'left',
      }),
    )
  })

  const footer =
    spec.footer ?? (spec.image === undefined ? '暂无授权现场图 · 可上传官方图后重排' : undefined)
  if (footer !== undefined) {
    elements.push(
      text(64, 730, split ? 500 : bottom ? 700 : 1072, 20, footer, {
        fontSize: 11,
        color: muted,
        textAlign: 'left',
      }),
    )
  }

  return { elements, width: WIDTH, height: HEIGHT }
}
