import { normalizeLabel } from '../layout/measure'
import type { BoundingBox } from '../../shared/geometry'
/**
 * 三级语义缩放常量与纯函数（issue #200）。
 *
 * 只做阈值、文本层级与字号补偿的无状态推导，不读 DOM、不写 Store。
 */

/** 远景 / 近景阈值：scale < FAR 为远景，FAR ≤ scale < NEAR 为中景，≥ NEAR 为近景（常规 70%–95% 适配视角直出全文） */
export const LOD_FAR_SCALE = 0.22
export const LOD_NEAR_SCALE = 0.5
/** 远景标题字号补偿上限，避免 20% 缩放下 5 倍放大溢出节点 */
export const LOD_FAR_FONT_SIZE_MAX = 32
/** 远景连线描边宽度 */
export const LOD_FAR_CONNECTOR_STROKE_WIDTH = 1
/** 中景摘要和多行正文共用的每行码点上限 */
export const LOD_SUMMARY_MAX_CHARS = 36

export type CanvasLod = 'far' | 'mid' | 'near'

/** 按视口 scale 解析离散 LOD 层级；NaN / 非正数按近景兜底 */
export function resolveLod(scale: number): CanvasLod {
  if (!Number.isFinite(scale) || scale <= 0) return 'near'
  if (scale < LOD_FAR_SCALE) return 'far'
  if (scale < LOD_NEAR_SCALE) return 'mid'
  return 'near'
}

/** 返回首个非空行的行号; 全为空白时返回 -1 */
function firstContentLineIndex(lines: readonly string[]): number {
  return lines.findIndex((line) => line.trim() !== '')
}

/** 折叠空白后取标题首个非空行（跳过前导空行，码点安全） */
export function lodTitle(text: string): string {
  const lines = text.split(/\r?\n/)
  const index = firstContentLineIndex(lines)
  if (index < 0) return ''
  return (lines[index] ?? '').replace(/\s+/g, ' ').trim()
}

/** 取标题之后的首行 / 首句作为摘要，不做 AI 生成 */
export function lodSummary(text: string): string {
  // 标题之后仍有正文才生成摘要;单行文本不重复标题;前导空行不参与摘要
  const lines = text.split(/\r?\n/)
  const titleIndex = firstContentLineIndex(lines)
  if (titleIndex < 0) return ''
  const rest = lines.slice(titleIndex + 1).join('\n')
  const body = rest.replace(/\s+/g, ' ').trim()
  if (body === '') return ''
  const source = body
  // 句末标点是中文句号/叹号/问号,或后跟空白/结尾的英文标点;小数点、版本号、URL 不切
  const sentence = source.split(/[。！？]|(?<=[.!?])(?=\s|$)/, 1)[0] ?? source
  const trimmed = sentence.trim()
  const chars = Array.from(trimmed)
  if (chars.length <= LOD_SUMMARY_MAX_CHARS) return trimmed
  return `${chars.slice(0, LOD_SUMMARY_MAX_CHARS).join('')}…`
}

/** 按 LOD 层级生成节点展示文本 */
export function lodDisplayText(text: string, lod: CanvasLod): string {
  text = normalizeLabel(text)
  if (lod === 'near') return text
  const title = lodTitle(text)
  if (lod === 'far') return title
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length >= 3)
    return lines
      .slice(0, 3)
      .map((line) => Array.from(line).slice(0, LOD_SUMMARY_MAX_CHARS).join(''))
      .join('\n')
  const summary = lodSummary(text)
  return summary === '' || summary === title ? title : `${title}\n${summary}`
}

/** 远景标题字号按 1/scale 补偿; 上限不低于原字号, 大标题不被反向缩小 */
export function lodLabelFontSize(base: number, scale: number, lod: CanvasLod): number {
  if (lod !== 'far' || !Number.isFinite(scale) || scale <= 0) return base
  const cap = Math.max(base, LOD_FAR_FONT_SIZE_MAX)
  return Math.min(cap, Math.round((base / scale) * 10) / 10)
}

/** 远景 foreignObject 尺寸放大倍数（与字号补偿同源）; 保底 >= 1, 大标题不被压缩 */
export function lodLabelScale(base: number, scale: number, lod: CanvasLod): number {
  if (lod !== 'far') return 1
  const cap = Math.max(base, LOD_FAR_FONT_SIZE_MAX)
  return Math.max(1, Math.min(cap / Math.max(1, base), Math.max(1, 1 / Math.max(0.01, scale))))
}

/** 独立文字远景补偿时固定对齐边，视口适应与 SVG 使用同一个外框。 */
export function lodLabelBox(
  box: BoundingBox,
  align: 'left' | 'center' | 'right',
  scale: number,
): BoundingBox {
  const width = Math.max(1, box.width * scale)
  const height = Math.max(1, box.height * scale)
  const anchor = align === 'left' ? 0 : align === 'right' ? 1 : 0.5
  return {
    x: box.x - (width - box.width) * anchor,
    y: box.y - (height - box.height) / 2,
    width,
    height,
  }
}
