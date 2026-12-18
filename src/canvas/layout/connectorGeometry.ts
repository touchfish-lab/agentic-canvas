import type { AnchorPosition, Point } from '../../shared/element'
import type { BoundingBox } from '../../shared/geometry'
import { decodeHtmlEntities, estimateTextWidth } from './measure'

interface CubicBezierPoints {
  readonly start: Point
  readonly c1: Point
  readonly c2: Point
  readonly end: Point
}

function anchorNormal(
  anchor: AnchorPosition | undefined,
  fallbackDx: number,
  fallbackDy: number,
): Point {
  switch (anchor) {
    case 'right':
      return { x: 1, y: 0 }
    case 'left':
      return { x: -1, y: 0 }
    case 'bottom':
      return { x: 0, y: 1 }
    case 'top':
      return { x: 0, y: -1 }
    default:
      return Math.abs(fallbackDx) >= Math.abs(fallbackDy)
        ? { x: fallbackDx >= 0 ? 1 : -1, y: 0 }
        : { x: 0, y: fallbackDy >= 0 ? 1 : -1 }
  }
}

/**
 * 计算连线起止端点之间的三次贝塞尔曲线控制点。
 *
 * 关键几何不变量：
 * 1. 当起止锚点法向沿同一主轴且与端点位移方向一致时，沿该主轴延伸 50%（上限 120px）；
 * 2. 当锚点反向、正交混用或主轴距离为 0 时，自动按实际位移主轴向内收敛，
 *    保证控制点严格落在起止端点包围盒内、沿主轴单调无回折，绝不越界或画出回环。
 */
export function computeCubicBezierPoints(
  from: Point,
  to: Point,
  fromAnchor?: AnchorPosition,
  toAnchor?: AnchorPosition,
): CubicBezierPoints {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const n1 = anchorNormal(fromAnchor, dx, dy)
  const n2 = anchorNormal(toAnchor, -dx, -dy)

  const horizontalAligned =
    n1.y === 0 && n2.y === 0 && n1.x === -n2.x && Math.abs(dx) > 0 && Math.sign(dx) === n1.x
  const verticalAligned =
    n1.x === 0 && n2.x === 0 && n1.y === -n2.y && Math.abs(dy) > 0 && Math.sign(dy) === n1.y

  if (horizontalAligned) {
    const handle = Math.min(120, Math.abs(dx) * 0.5)
    return {
      start: from,
      c1: { x: from.x + n1.x * handle, y: from.y },
      c2: { x: to.x + n2.x * handle, y: to.y },
      end: to,
    }
  }
  if (verticalAligned) {
    const handle = Math.min(120, Math.abs(dy) * 0.5)
    return {
      start: from,
      c1: { x: from.x, y: from.y + n1.y * handle },
      c2: { x: to.x, y: to.y + n2.y * handle },
      end: to,
    }
  }

  // 非共线/反向/零主轴距退化：按实际位移主轴向内取控制点，严格保持单调且不超出端点包围盒
  if (Math.abs(dx) >= Math.abs(dy)) {
    const dir = dx >= 0 ? 1 : -1
    const handle = Math.abs(dx) > 0 ? Math.min(120, Math.abs(dx) * 0.5) : 0
    return {
      start: from,
      c1: { x: from.x + dir * handle, y: from.y },
      c2: { x: to.x - dir * handle, y: to.y },
      end: to,
    }
  }
  const dir = dy >= 0 ? 1 : -1
  const handle = Math.abs(dy) > 0 ? Math.min(120, Math.abs(dy) * 0.5) : 0
  return {
    start: from,
    c1: { x: from.x, y: from.y + dir * handle },
    c2: { x: to.x, y: to.y - dir * handle },
    end: to,
  }
}

/** 共用渲染控制点对曲线采样，用于避障、命中与几何回执，不改变最终 SVG 曲线。 */
export function sampleCubicBezier(
  from: Point,
  to: Point,
  fromAnchor?: AnchorPosition,
  toAnchor?: AnchorPosition,
): readonly Point[] {
  if (from.x === to.x || from.y === to.y) return [from, to]
  const { c1, c2 } = computeCubicBezierPoints(from, to, fromAnchor, toAnchor)
  // 分段误差随跨度线性增长、随段数平方衰减。用偶数段保留曲线中点。
  const span = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))
  const count = 2 * Math.min(64, Math.max(4, Math.ceil(Math.sqrt(span))))
  const points = [from]
  for (let i = 1; i < count; i++) {
    const t = i / count
    const u = 1 - t
    const at = (axis: 'x' | 'y') =>
      u ** 3 * from[axis] + 3 * u * u * t * c1[axis] + 3 * u * t * t * c2[axis] + t ** 3 * to[axis]
    points.push({ x: at('x'), y: at('y') })
  }
  points.push(to)
  return points
}

/** 计算折线路径按弧长折半的中点坐标 */
export function polylineMidpoint(points: readonly Point[]): Point {
  const segments: { from: Point; to: Point; length: number }[] = []
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    if (from === undefined || to === undefined) continue
    segments.push({ from, to, length: Math.hypot(to.x - from.x, to.y - from.y) })
  }
  const total = segments.reduce((sum, segment) => sum + segment.length, 0)
  if (total === 0) return points[0] ?? { x: 0, y: 0 }
  let remaining = total / 2
  for (const segment of segments) {
    if (remaining <= segment.length) {
      const ratio = segment.length === 0 ? 0 : remaining / segment.length
      return {
        x: segment.from.x + (segment.to.x - segment.from.x) * ratio,
        y: segment.from.y + (segment.to.y - segment.from.y) * ratio,
      }
    }
    remaining -= segment.length
  }
  return points.at(-1) ?? { x: 0, y: 0 }
}

const labelTypeface = 'Noto Sans SC'
export const connectorLabelFont = {
  fontSize: 12,
  fontFamily: `'${labelTypeface}', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`,
  fontWeight: 500,
} as const

const { fontFamily, fontSize, fontWeight } = connectorLabelFont
const labelFont = fontWeight + ' ' + fontSize + 'px ' + fontFamily
let labelContext: CanvasRenderingContext2D | null | undefined
let labelFace: FontFace | undefined

function connectorFontFace(fonts: FontFaceSet) {
  // 安装了同名系统字体时，check 在 Web 字体尚未加载时也可能为真。跟踪样式表中的实际字重。
  if (!labelFace || !fonts.has(labelFace)) {
    labelFace = Array.from(fonts).find(
      (face) =>
        face.family.replace(/["']/g, '') === labelTypeface && face.weight === String(fontWeight),
    )
  }
  return labelFace
}

export function connectorFontReady() {
  if (typeof document === 'undefined' || !document.fonts) return true
  const face = connectorFontFace(document.fonts)
  // Web 字体失败后浏览器将稳定使用备用字体，也要让暂存的布局按最终字形重测。
  return face
    ? face.status === 'loaded' || face.status === 'error'
    : document.fonts.check(labelFont)
}

export function loadConnectorFont() {
  if (typeof document === 'undefined' || !document.fonts) return
  const face = connectorFontFace(document.fonts)
  // 远景下 SVG 隐藏连线文字，浏览器可能不会主动加载；失败由 loadingerror 通知订阅者。
  if (face?.status === 'unloaded') void face.load().catch(() => undefined)
}

/** SVG 默认折叠空白。浏览器按实际字体测量，离线评测和无布局环境按中英文字宽估算。 */
function measureLabel(text: string) {
  if (!text) return 0
  if (
    labelContext === undefined &&
    typeof CanvasRenderingContext2D !== 'undefined' &&
    typeof document !== 'undefined'
  ) {
    labelContext = document.createElement('canvas').getContext('2d')
    if (labelContext) labelContext.font = labelFont
  }
  const line = text.replace(/[ \t\n\r]+/g, ' ').trim()
  const width = labelContext?.measureText(line).width ?? estimateTextWidth(line, fontSize)
  return Math.max(36, Math.ceil(width) + 16)
}

/** 标签位于连线中点上方，渲染与视口适配共用同一包围盒。 */
export function connectorLabelBox(mid: Point, text: string): BoundingBox {
  const width = measureLabel(decodeHtmlEntities(text))
  return { x: mid.x - width / 2, y: mid.y - 20, width, height: 20 }
}

/** 优先在原中点放标签，冲突时沿实际路径取就近的空位。狭窄走廊还允许将药丸居中压在线上。 */
export function nearestLabelPoint(
  points: readonly Point[],
  mid: Point,
  width: number,
  fits: (point: Point) => boolean,
) {
  if (fits(mid)) return mid
  let best: Point | undefined
  let cost = Infinity
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const dx = b.x - a.x,
      dy = b.y - a.y
    const steps = Math.min(64, Math.ceil(Math.hypot(dx, dy) / 8))
    if (!steps) continue
    // 必要时让标签的上沿或左右边缘贴线，文字仍与自己的分支相连。
    const offsets =
      Math.abs(dx) >= Math.abs(dy)
        ? ([
            [0, 0],
            [0, 10],
            [0, 20],
          ] as const)
        : ([
            [0, 0],
            [0, 10],
            [-width / 2, 10],
            [width / 2, 10],
          ] as const)
    for (let j = 0; j <= steps; j++) {
      const x = a.x + (dx * j) / steps,
        y = a.y + (dy * j) / steps
      const distance = Math.hypot(x - mid.x, y - mid.y)
      if (distance >= cost) continue
      for (const [sx, sy] of offsets) {
        const candidate = { x: x + sx, y: y + sy }
        const score = distance + Math.abs(sx) + sy
        if (score < cost && fits(candidate)) {
          cost = score
          best = candidate
          break
        }
      }
    }
  }
  return best
}
