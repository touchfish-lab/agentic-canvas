import { containerTitleHeight, decodeHtmlEntities, splitLabelExpressions } from '../layout/measure'
import { connectorLabelFont } from '../layout/connectorGeometry'
import { readableInk } from '../layout/domain'
import { partitionTitleBox } from '../layout/partitionGrid'
import { routeEdge } from '../layout/spatial'
/**
 * 画布元素的 SVG 渲染组件(任务 6.1, M1-F, M2 交互与归因增强)
 *
 * 规范依据: openspec/changes/m1-vertical-slice/specs/canvas-rendering/spec.md
 *          openspec/changes/a-canvas-polish-and-collab/specs/canvas-attribution/spec.md
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 约定:
 * 1. 渲染层只读数据, 组件均为无状态纯展示
 * 2. 每个元素渲染为一个 <g data-element-id="...">, 瞬态状态以
 *    data-highlighted / data-focused 属性呈现, 供样式与测试定位
 * 3. connector 端点实时按两端元素几何单次重算(消除重复路径计算, 审查整改 5.7),
 *    箭头使用显式描边色 marker(消除 Safari context-stroke 兼容性问题, 审查整改 5.6)
 */

import { memo, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type {
  CanvasElement,
  ConnectorElement,
  ImageElement,
  Point,
  ShapeElement,
  TextElement,
  TextElementStyle,
} from '../../shared/element'
import { computeBoundingBox } from '../../shared/geometry'
import { displayImageSrc } from './imageSrc'
import {
  lodDisplayText,
  lodLabelBox,
  lodLabelFontSize,
  lodLabelScale,
  LOD_FAR_CONNECTOR_STROKE_WIDTH,
  type CanvasLod,
} from './lod'
import {
  ATTRIBUTION_PALETTE,
  type ElementAttribution,
  formatAttributionBadge,
} from '../attribution'
import { connectorLabelBox, resolveConnectorPath } from './connectorPath'
import {
  DEFAULT_CANVAS_VISUAL_THEME,
  FOCUS_PADDING,
  FOCUS_STROKE,
  HIGHLIGHT_PADDING,
  HIGHLIGHT_STROKE,
  type CanvasVisualTheme,
} from './theme'

function estimateTextLines(
  paragraphs: readonly string[],
  usableWidth: number,
  size: number,
): number {
  let lineCount = 0
  for (const para of paragraphs) {
    if (para === '') {
      lineCount += 1
      continue
    }
    let ems = 0
    for (const ch of para) {
      ems += ch.charCodeAt(0) > 255 ? 1.0 : 0.58
    }
    lineCount += Math.max(1, Math.ceil((ems * size) / usableWidth))
  }
  return lineCount
}

/**
 * 按换行符与中英文视觉宽寻找能够容纳于框内的最大可用字号（以 0.5px 步进向下收敛），
 * 避免线性比例公式在缩字同时减少折行数时造成过度缩字。不依赖 DOM 测量，保证 jsdom/SSR 稳定。
 */
function fitFontSize(text: string, width: number, height: number, base: number): number {
  if (text === '') return base
  const padY = height <= 42 ? 4 : 10
  const usableWidth = Math.max(1, width - 16)
  const usableHeight = Math.max(1, height - padY)
  const paragraphs = text.split(/\r?\n/)
  const minFont = Math.min(base, 11)
  for (
    let candidate = base;
    candidate >= minFont;
    candidate = Math.round((candidate - 0.5) * 2) / 2
  ) {
    const lines = estimateTextLines(paragraphs, usableWidth, candidate)
    const maxLines = Math.max(1, Math.floor((usableHeight + 2) / (candidate * 1.28)))
    if (lines <= maxLines) return candidate
  }
  return minFont
}

/**
 * 远景单行图形标签字号按节点可用宽度封顶, 避免 1/scale 补偿把 5~8 字短标题撑爆截成 `...`。
 */
function fitConstrainedFarFontSize(
  title: string,
  width: number,
  base: number,
  compensated: number,
): number | undefined {
  if (title === '') return compensated
  const usableWidth = Math.max(1, width - 16)
  const visualEms = Array.from(title).reduce(
    (sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 1.04 : 0.6),
    0,
  )
  if (visualEms <= 0) return compensated
  const maxWithoutChop = Math.floor(usableWidth / visualEms)
  return maxWithoutChop < base ? undefined : Math.min(compensated, maxWithoutChop)
}

// 远景卡片按每行原文计算字号，确保放大后的正文仍可留在原框内。
function farBodyFontSize(text: string, width: number, height: number, base: number, cap: number) {
  if (!text.includes('\n')) return undefined
  const lines = text.split(/\r?\n/)
  let size = Math.min(cap, Math.floor((height - 12) / (lines.length * 1.35)))
  for (const line of lines) {
    const ems = Array.from(line).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 1.05 : 0.7), 0)
    if (ems > 0) size = Math.min(size, Math.floor((width - 16) / ems))
  }
  return size >= Math.max(base, 18) ? size : undefined
}

// 浏览器可在逗号、斜杠之后折行。把短公式和矩阵维度作为一个行内盒，旧卡片过窄时仍可折行。
function labelContent(text: string) {
  if (!text.includes('[') && !text.includes('(')) return text
  const parts = splitLabelExpressions(text)
  if (parts.length === 1) return text
  return (
    <span style={{ minWidth: 0 }}>
      {parts.map((part, index) =>
        index % 2 ? (
          <span key={index} style={{ display: 'inline-block', maxWidth: '100%' }}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  )
}

function ElementLabel({
  text,
  x,
  y,
  width,
  height,
  fontSize,
  color,
  align = 'center',
  fontWeight,
  fontFamily,
  fontStyle,
  letterSpacing,
  textTransform,
  textStroke,
  textStrokeWidth,
  textShadow,
  textFill,
  opacity,
  lod = 'near',
  viewportScale = 1,
  constrainToNode = false,
}: {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly fontSize: number
  readonly color: string
  readonly align?: 'left' | 'center' | 'right'
  readonly fontWeight?: string | number
  readonly fontFamily?: string
  readonly fontStyle?: 'normal' | 'italic'
  readonly letterSpacing?: number
  readonly textTransform?: 'none' | 'uppercase'
  readonly textStroke?: string
  readonly textStrokeWidth?: number
  readonly textShadow?: 'auto' | 'none' | 'poster'
  readonly textFill?: 'solid' | 'gold' | 'silver'
  readonly opacity?: number
  readonly lod?: CanvasLod
  readonly viewportScale?: number
  /** 远景图形标签约束在节点内，空间不足时仅显示标题。 */
  readonly constrainToNode?: boolean
}) {
  const isFar = lod === 'far'
  const fullText = lodDisplayText(text, 'near')
  const farCompensated = lodLabelFontSize(fontSize, viewportScale, lod)
  const constrained = isFar && constrainToNode
  const bodySize = constrained
    ? farBodyFontSize(fullText, width, height, fontSize, farCompensated)
    : undefined
  const display = lod === 'near' || bodySize !== undefined ? fullText : lodDisplayText(text, lod)
  const singleLineSize =
    constrained && bodySize === undefined
      ? fitConstrainedFarFontSize(display, width, fontSize, farCompensated)
      : undefined
  const singleLine = singleLineSize !== undefined
  const content = singleLine ? display : labelContent(display)
  // 近景的表达式行内盒也属于屏上排版。沿用导出器的全文还原机制，三个档位都保留原始纯文本。
  const restoreText = lod !== 'near' || typeof content !== 'string'
  // 原字号也放不下一行的标题保留自然折行，避免强制单行裁掉末字。
  const labelFontSize =
    singleLineSize ??
    bodySize ??
    (isFar && !constrained ? farCompensated : fitFontSize(display, width, height, fontSize))
  const labelScale = constrained ? 1 : lodLabelScale(fontSize, viewportScale, lod)
  const label = lodLabelBox({ x, y, width, height }, align, labelScale)
  return (
    <foreignObject
      x={label.x}
      y={label.y}
      width={label.width}
      height={label.height}
      // 远景放大层只负责视觉, 点击/拖拽交回按真实 element.size 渲染的图形或文本命中层
      pointerEvents={isFar ? 'none' : undefined}
      data-lod-scale={isFar ? labelScale : undefined}
      data-lod-near-x={isFar ? x : undefined}
      data-lod-near-y={isFar ? y : undefined}
      data-lod-near-width={isFar ? Math.max(1, width) : undefined}
      data-lod-near-height={isFar ? Math.max(1, height) : undefined}
    >
      <div
        data-role="element-label"
        data-lod-full-text={restoreText ? fullText : undefined}
        data-lod-font-size={
          lod === 'near' ? undefined : fitFontSize(fullText, width, height, fontSize)
        }
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          padding: height <= 42 ? '2px 8px' : '6px 8px',
          // 固定文字列的可用宽度，避免长标识符的最小内容宽度把行首挤出内边距。
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          alignItems: 'center',
          textAlign: align,
          fontSize: labelFontSize,
          fontFamily:
            fontFamily ??
            "'Plus Jakarta Sans', -apple-system, 'SF Pro Text', 'PingFang SC', 'HarmonyOS Sans', 'Noto Sans SC', sans-serif",
          fontStyle,
          fontWeight,
          letterSpacing: letterSpacing === undefined ? undefined : `${letterSpacing}px`,
          textTransform,
          ...(textStroke === undefined
            ? {}
            : { WebkitTextStroke: `${textStrokeWidth ?? 0.5}px ${textStroke}` }),
          color,
          opacity,
          ...(textFill === 'gold'
            ? {
                backgroundImage: 'linear-gradient(180deg, #fffbe6 0%, #ffd166 48%, #d49212 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }
            : textFill === 'silver'
              ? {
                  backgroundImage: 'linear-gradient(180deg, #ffffff 0%, #d7dde7 52%, #7b8797 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }
              : {}),
          // 海报标题使用显式投影，普通画布文字保持清晰锐利
          textShadow:
            textShadow === 'poster'
              ? '0 3px 0 rgba(0, 0, 0, 0.28), 0 14px 32px rgba(0, 0, 0, 0.62)'
              : 'none',
          lineHeight: 1.35,
          overflow: 'hidden',
          overflowWrap: 'anywhere',
          wordBreak: 'normal',
          // 多段文本超过浏览器的均衡折行上限时，逐段避开末行孤字。
          textWrapStyle: fullText.includes('\n') ? 'pretty' : 'balance',
          lineBreak: 'strict',
          whiteSpace: 'pre-wrap',
        }}
      >
        {singleLine ? (
          <span
            style={{
              display: 'block',
              width: '100%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {display}
          </span>
        ) : (
          content
        )}
      </div>
    </foreignObject>
  )
}

/** 文本元素: foreignObject 承载自动换行的 HTML 文本容器 */
function TextElementView({
  element,
  canvasTheme,
  lod,
  viewportScale,
}: {
  readonly element: TextElement
  readonly canvasTheme: CanvasVisualTheme
  readonly lod: CanvasLod
  readonly viewportScale: number
}) {
  const style = element.style as TextElementStyle
  return (
    <>
      {lod === 'far' && (
        // 远景标签层不接收指针事件, 由按真实 element.size 渲染的透明命中层承接点击/拖拽
        <rect
          data-role="lod-text-hit"
          x={element.position.x}
          y={element.position.y}
          width={Math.max(1, element.size.width)}
          height={Math.max(1, element.size.height)}
          fill="none"
          pointerEvents="all"
        />
      )}
      <ElementLabel
        text={element.text}
        x={element.position.x}
        y={element.position.y}
        width={element.size.width}
        height={element.size.height}
        fontSize={style.fontSize ?? 14}
        color={style.color ?? canvasTheme.textColor}
        align={style.textAlign ?? 'left'}
        fontWeight={style.fontWeight}
        fontFamily={style.fontFamily}
        fontStyle={style.fontStyle}
        letterSpacing={style.letterSpacing}
        textTransform={style.textTransform}
        textStroke={style.textStroke}
        textStrokeWidth={style.textStrokeWidth}
        textShadow={style.textShadow}
        textFill={style.textFill}
        opacity={style.opacity}
        lod={lod}
        viewportScale={viewportScale}
        // 属于结构化场景的密集文本行（如参数卡/对比表）在远景缩放下约束在自身盒内，避免放大溢出重叠
        constrainToNode={element.sceneId !== undefined}
      />
    </>
  )
}

/** 图形元素: 按 shapeKind 渲染矩形/椭圆/菱形/三角形/六边形/星形, 标签居中 */
function ShapeElementView({
  backdrop,
  elements,
  element,
  canvasTheme,
  lod,
  viewportScale,
}: {
  readonly backdrop?: boolean
  readonly elements: Readonly<Record<string, CanvasElement>>
  readonly element: ShapeElement
  readonly canvasTheme: CanvasVisualTheme
  readonly lod: CanvasLod
  readonly viewportScale: number
}) {
  const { x, y } = element.position
  const { width, height } = element.size
  const cx = x + width / 2
  const cy = y + height / 2
  const style = element.style
  const kindTheme = canvasTheme.shapeKindColors[element.shapeKind]
  const stroke = style.stroke ?? kindTheme.stroke ?? canvasTheme.shapeDefaultStroke
  const hasVisibleStroke = stroke !== '' && stroke !== 'none' && stroke !== 'transparent'
  const strokeWidth = style.strokeWidth ?? (hasVisibleStroke ? 1.5 : 0)
  const fill =
    style.fill ??
    (canvasTheme.wireframe ? 'transparent' : (kindTheme.fill ?? canvasTheme.shapeDefaultFill))
  const textColor = readableInk(fill, style.color ?? kindTheme.color ?? canvasTheme.textColor)

  let shapeNode: ReactNode
  switch (element.shapeKind) {
    case 'rectangle':
      shapeNode = (
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          rx={style.borderRadius ?? canvasTheme.shapeBorderRadius ?? 8}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )
      break
    case 'circle':
      shapeNode = (
        <ellipse
          cx={cx}
          cy={cy}
          rx={width / 2}
          ry={height / 2}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )
      break
    case 'diamond':
      shapeNode = (
        <polygon
          points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )
      break
    case 'triangle':
      shapeNode = (
        <polygon
          points={`${cx},${y} ${x + width},${y + height} ${x},${y + height}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )
      break
    case 'hexagon':
      shapeNode = (
        <polygon
          points={[
            [x + width * 0.25, y],
            [x + width * 0.75, y],
            [x + width, cy],
            [x + width * 0.75, y + height],
            [x + width * 0.25, y + height],
            [x, cy],
          ]
            .map(([px, py]) => `${px},${py}`)
            .join(' ')}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
      )
      break
    case 'star': {
      const outer = Math.min(width, height) / 2
      const inner = outer * 0.45
      const points: string[] = []
      for (let index = 0; index < 10; index += 1) {
        const angle = -Math.PI / 2 + (index * Math.PI) / 5
        const radius = index % 2 === 0 ? outer : inner
        points.push(`${cx + Math.cos(angle) * radius},${cy + Math.sin(angle) * radius}`)
      }
      shapeNode = (
        <polygon points={points.join(' ')} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      )
      break
    }
  }

  const shapeShadowStyle =
    canvasTheme.shapeShadow === 'none'
      ? undefined
      : {
          filter: `var(--canvas-shape-filter, ${canvasTheme.shapeShadow ?? 'drop-shadow(0 2px 6px rgba(15, 23, 42, 0.06))'})`,
        }

  const diamond = element.shapeKind === 'diamond'
  const insetY = diamond ? height * 0.25 : height <= 42 ? 2 : 4
  const titleBox =
    backdrop && element.text
      ? partitionTitleBox(element, element.text, style.fontSize ?? 14, Object.values(elements))
      : null
  const shapeAlign =
    style.textAlign === 'left' || style.textAlign === 'right' || style.textAlign === 'center'
      ? style.textAlign
      : 'center'
  const shapeWeight =
    typeof style.fontWeight === 'number' || typeof style.fontWeight === 'string'
      ? style.fontWeight
      : undefined
  return (
    <g>
      <g style={shapeShadowStyle}>{shapeNode}</g>
      {element.text !== '' && (
        <ElementLabel
          text={element.text}
          x={titleBox?.x ?? x + (diamond ? width * 0.25 : 4)}
          y={titleBox?.y ?? y + insetY}
          width={titleBox?.width ?? (diamond ? width * 0.5 : width - 8)}
          height={
            titleBox?.height ??
            (backdrop
              ? Math.min(
                  containerTitleHeight(style.fontSize ?? 14, element.text, width),
                  height - 8,
                )
              : height - insetY * 2)
          }
          fontSize={style.fontSize ?? 14}
          fontWeight={shapeWeight}
          color={textColor}
          textShadow="none"
          align={shapeAlign}
          lod={lod}
          viewportScale={viewportScale}
          constrainToNode={lod === 'far'}
        />
      )}
    </g>
  )
}

function ImageElementView({ element }: { element: ImageElement }) {
  const { x, y } = element.position
  const { width, height } = element.size
  return (
    <image
      data-role="image-element"
      href={displayImageSrc(element.src)}
      x={x}
      y={y}
      width={width}
      height={height}
      preserveAspectRatio={
        element.style.fit === 'contain'
          ? 'xMidYMid meet'
          : element.style.fit === 'cover-top'
            ? 'xMidYMin slice'
            : element.style.fit === 'cover-bottom'
              ? 'xMidYMax slice'
              : 'xMidYMid slice'
      }
      style={{
        pointerEvents: 'none',
        ...(element.style.filter === 'grayscale'
          ? { filter: 'grayscale(1) contrast(1.08)' }
          : element.style.filter === 'sepia'
            ? { filter: 'sepia(0.32) saturate(1.15)' }
            : element.style.filter === 'cinematic'
              ? { filter: 'saturate(0.82) contrast(1.12)' }
              : {}),
      }}
    />
  )
}

function ConnectorElementView({
  element,
  points,
  canvasTheme,
  lod,
}: {
  readonly element: ConnectorElement
  readonly points: readonly Point[]
  readonly canvasTheme: CanvasVisualTheme
  readonly lod: CanvasLod
}) {
  const style = element.style
  // 与属性栏、工具和导出保持一致，旧文档只有显式 false 才隐藏终点箭头。
  const arrowEnd = style.arrowEnd !== false
  const stroke = style.stroke ?? canvasTheme.connectorStroke
  const strokeWidth = lod === 'far' ? LOD_FAR_CONNECTOR_STROKE_WIDTH : (style.strokeWidth ?? 2)
  const { d, mid } = resolveConnectorPath(element, points)
  // 审查整改 5.6: 为每条连线生成独立描边色 marker, 不依赖 Safari 兼容性存疑的 context-stroke
  const startMarkerId = `connector-arrow-start-${element.id}`
  const endMarkerId = `connector-arrow-end-${element.id}`
  const hasLabel = lod !== 'far' && element.text !== undefined && element.text !== ''
  const labelText = decodeHtmlEntities(element.text ?? '')
  const labelBox = connectorLabelBox(mid, element.text ?? '')
  // 远景导出近景化元数据:连线自身记录线宽与标签几何 / 主题色,标签组不渲染但仍可重建
  const farConnectorMetadata =
    lod === 'far'
      ? {
          'data-lod-near-stroke-width': String(style.strokeWidth ?? 2),
          'data-lod-connector-label': labelText,
          'data-lod-connector-mid-x': String(mid.x),
          'data-lod-connector-mid-y': String(mid.y),
          'data-lod-connector-label-width': String(labelBox.width),
          'data-lod-connector-label-bg': canvasTheme.connectorLabelBg,
          'data-lod-connector-label-border': canvasTheme.connectorLabelBorder,
          'data-lod-connector-label-text': canvasTheme.connectorLabelText,
        }
      : {}

  return (
    <g>
      {(style.arrowStart || arrowEnd) && (
        <defs>
          {style.arrowStart && (
            <marker
              id={startMarkerId}
              viewBox="0 0 10 10"
              refX="1"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M 10 0 L 0 5 L 10 10 z" fill={stroke} />
            </marker>
          )}
          {arrowEnd && (
            <marker
              id={endMarkerId}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill={stroke} />
            </marker>
          )}
        </defs>
      )}
      {/* 14px 透明热区路径, 解决细连线难点击与难双击编辑标签的问题 */}
      <path
        data-role="connector-hit"
        d={d}
        fill="none"
        stroke="transparent"
        strokeWidth={14}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ cursor: 'pointer' }}
      />
      <path
        data-role="connector-line"
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={style.strokeStyle === 'dashed' ? '8 6' : undefined}
        markerStart={style.arrowStart ? `url(#${startMarkerId})` : undefined}
        markerEnd={arrowEnd ? `url(#${endMarkerId})` : undefined}
        style={{ pointerEvents: 'none' }}
        {...farConnectorMetadata}
      />
      {hasLabel && (
        <g data-role="connector-label-group" style={{ cursor: 'pointer' }}>
          <rect
            data-role="connector-label-bg"
            {...labelBox}
            rx={6}
            fill={canvasTheme.connectorLabelBg}
            stroke={canvasTheme.connectorLabelBorder}
            strokeWidth={1}
          />
          <text
            data-role="connector-label"
            x={mid.x}
            y={mid.y - 6}
            textAnchor="middle"
            {...connectorLabelFont}
            fill={canvasTheme.connectorLabelText}
          >
            {labelText}
          </text>
        </g>
      )}
    </g>
  )
}

function AttributionBadgeView({
  attribution,
  isConnector,
  anchor,
  bbox,
}: {
  readonly attribution: ElementAttribution
  readonly isConnector: boolean
  readonly anchor: Point
  readonly bbox: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
}) {
  const palette = ATTRIBUTION_PALETTE[attribution.kind]
  const label = formatAttributionBadge(attribution)
  const badgeWidth = Math.max(24, label.length * 7 + 12)
  const badgeHeight = 16
  const badgeX = isConnector ? anchor.x - badgeWidth / 2 : bbox.x + bbox.width - badgeWidth + 4
  const badgeY = isConnector ? anchor.y + 4 : bbox.y - 9

  return (
    <g data-role="attribution-badge" data-attribution={attribution.kind} pointerEvents="none">
      <rect
        x={badgeX}
        y={badgeY}
        width={badgeWidth}
        height={badgeHeight}
        rx={8}
        fill={palette.badgeBg}
        stroke="#ffffff"
        strokeWidth={1.2}
      />
      <text
        x={badgeX + badgeWidth / 2}
        y={badgeY + 11.5}
        textAnchor="middle"
        fontSize={9.5}
        fontFamily="'Noto Sans SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        fontWeight={700}
        fill={palette.badgeText}
      >
        {label}
      </text>
    </g>
  )
}

export interface ElementViewProps {
  readonly backdrop?: boolean
  readonly element: CanvasElement
  readonly elements: Readonly<Record<string, CanvasElement>>
  readonly highlighted: boolean
  readonly focused: boolean
  readonly selected?: boolean
  readonly attribution?: ElementAttribution
  readonly dimmed?: boolean
  /** 瞬态高亮期间的非目标元素弱化(与归因筛选弱化共用视觉,不写 Store) */
  readonly transientDimmed?: boolean
  readonly lod?: CanvasLod
  readonly viewportScale?: number
  readonly canvasTheme?: CanvasVisualTheme
  readonly editing?: boolean
  readonly onPointerDown?: (event: ReactPointerEvent<SVGGElement>) => void
}

/**
 * 单个元素的渲染入口(含高亮/聚焦瞬态视觉与可选归因角标)，按元素级 memo 避免拖拽单节点时全画布重绘
 */
function ElementViewBase({
  backdrop,
  element,
  elements,
  highlighted,
  focused,
  selected = false,
  attribution,
  dimmed = false,
  transientDimmed = false,
  lod = 'near',
  viewportScale = 1,
  canvasTheme = DEFAULT_CANVAS_VISUAL_THEME,
  editing = false,
  onPointerDown,
}: ElementViewProps) {
  let content: ReactNode = null
  let connectorPoints: readonly Point[] | null = null

  if (element.type === 'text') {
    content = (
      <TextElementView
        element={editing ? { ...element, text: '' } : element}
        canvasTheme={canvasTheme}
        lod={lod}
        viewportScale={viewportScale}
      />
    )
  } else if (element.type === 'shape') {
    content = (
      <ShapeElementView
        backdrop={backdrop}
        elements={elements}
        element={editing ? { ...element, text: '' } : element}
        canvasTheme={canvasTheme}
        lod={lod}
        viewportScale={viewportScale}
      />
    )
  } else if (element.type === 'image') {
    content = <ImageElementView element={element} />
  } else if (element.type === 'scene') {
    content = null
  } else {
    const fromElement = elements[element.fromId]
    const toElement = elements[element.toId]
    // 结构不变量保证两端存在;渲染层遇到缺口时跳过该连线, 不崩溃
    if (fromElement && toElement) {
      // 审查整改 5.7: 单次计算折线路径点列并复用于视图与包围盒
      connectorPoints = routeEdge(element, elements)
      content = (
        <ConnectorElementView
          element={editing ? { ...element, text: '' } : element}
          points={connectorPoints}
          canvasTheme={canvasTheme}
          lod={lod}
        />
      )
    }
  }

  const connectorGeom =
    element.type === 'connector' && connectorPoints !== null
      ? resolveConnectorPath(element, connectorPoints)
      : null

  const overlayBBox =
    connectorGeom !== null ? connectorGeom.bbox : computeBoundingBox(element.position, element.size)

  const connectorMid = connectorGeom !== null ? connectorGeom.mid : overlayBBox

  return (
    <g
      data-element-id={element.id}
      data-type={element.type}
      data-attribution={attribution?.kind}
      onPointerDown={onPointerDown}
      data-highlighted={highlighted ? 'true' : undefined}
      data-focused={focused ? 'true' : undefined}
      data-transient-dimmed={transientDimmed ? 'true' : undefined}
      style={
        dimmed || transientDimmed ? { opacity: 0.25, transition: 'opacity 140ms ease' } : undefined
      }
    >
      {content}
      {attribution !== undefined && content !== null && (
        <AttributionBadgeView
          attribution={attribution}
          isConnector={element.type === 'connector'}
          anchor={{ x: connectorMid.x, y: connectorMid.y }}
          bbox={overlayBBox}
        />
      )}
      {highlighted &&
        !selected &&
        (connectorGeom !== null ? (
          <path
            data-role="highlight-ring"
            d={connectorGeom.d}
            fill="none"
            stroke={canvasTheme.highlightStroke ?? HIGHLIGHT_STROKE}
            strokeWidth={8}
            strokeOpacity={0.35}
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        ) : (
          <rect
            data-role="highlight-ring"
            x={overlayBBox.x - HIGHLIGHT_PADDING}
            y={overlayBBox.y - HIGHLIGHT_PADDING}
            width={overlayBBox.width + HIGHLIGHT_PADDING * 2}
            height={overlayBBox.height + HIGHLIGHT_PADDING * 2}
            rx={6}
            fill="none"
            stroke={canvasTheme.highlightStroke ?? HIGHLIGHT_STROKE}
            strokeWidth={1.75}
          />
        ))}
      {focused &&
        !selected &&
        (connectorGeom !== null ? (
          <path
            data-role="focus-ring"
            d={connectorGeom.d}
            fill="none"
            stroke={canvasTheme.focusStroke ?? FOCUS_STROKE}
            strokeWidth={4.5}
            strokeOpacity={0.55}
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        ) : (
          <rect
            data-role="focus-ring"
            x={overlayBBox.x - FOCUS_PADDING}
            y={overlayBBox.y - FOCUS_PADDING}
            width={overlayBBox.width + FOCUS_PADDING * 2}
            height={overlayBBox.height + FOCUS_PADDING * 2}
            rx={5}
            fill="none"
            stroke={canvasTheme.focusStroke ?? FOCUS_STROKE}
            strokeWidth={2}
          />
        ))}
    </g>
  )
}

function areElementViewPropsEqual(prev: ElementViewProps, next: ElementViewProps): boolean {
  if (
    prev.backdrop !== next.backdrop ||
    (prev.backdrop && prev.elements !== next.elements) ||
    prev.element !== next.element ||
    prev.lod !== next.lod ||
    prev.viewportScale !== next.viewportScale ||
    prev.transientDimmed !== next.transientDimmed ||
    prev.editing !== next.editing ||
    prev.onPointerDown !== next.onPointerDown ||
    prev.highlighted !== next.highlighted ||
    prev.focused !== next.focused ||
    prev.selected !== next.selected ||
    prev.dimmed !== next.dimmed ||
    prev.canvasTheme !== next.canvasTheme ||
    prev.attribution?.kind !== next.attribution?.kind ||
    prev.attribution?.actorId !== next.attribution?.actorId
  ) {
    return false
  }
  if (prev.element.type === 'connector' && next.element.type === 'connector') {
    return (
      prev.elements === next.elements &&
      prev.elements[prev.element.toId] === next.elements[next.element.toId]
    )
  }
  return true
}

export const ElementView = memo(ElementViewBase, areElementViewPropsEqual)
