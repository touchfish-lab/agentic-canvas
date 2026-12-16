/**
 * 画布导出工具: 支持导出独立可浏览的 SVG 矢量文件与完整 CanvasDocument JSON 文件
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 */

import { computeConnectorPathPoints } from '../shared/geometry'
import { resolveConnectorPath } from './renderer/connectorPath'
import { contrastRatio, parseColor } from './interactions/placeholderColor'
import type { CanvasDocument, CanvasElement } from '../shared/element'
import type { AttributedTransaction } from '../shared/transaction'
import { connectorLabelFont } from './layout/connectorGeometry'

export interface CanvasReproBundle {
  readonly kind: 'agentic-canvas-repro'
  readonly version: 1
  readonly exportedAt: string
  readonly title: string
  readonly document: CanvasDocument
  readonly transactions: readonly AttributedTransaction[]
  readonly selectedIds: readonly string[]
  readonly sessionEvents?: readonly unknown[]
}

export interface CreateReproBundleInput {
  readonly title?: string
  readonly document: CanvasDocument
  readonly transactions: readonly AttributedTransaction[]
  readonly selectedIds: readonly string[]
  readonly sessionEvents?: readonly unknown[]
  readonly exportedAt?: string
}

/** 生成安全的文件名基名 */
export function sanitizeExportFilename(
  title: string | undefined,
  fallback: string = 'canvas',
): string {
  const cleaned = (title ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 64)
  return cleaned || fallback
}

/** 导出取景区域(画布坐标系) */
export interface ExportRegion {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 导出取景范围: 完整画板 / 自适应全部内容 / 仅选中元素 */
export type ExportRegionMode = 'board' | 'content' | 'selection'

/** 导出背景: 跟随当前主题(含网格,与画布所见一致) / 纯白 / 透明 */
export type ExportBackground = 'theme' | 'white' | 'transparent'

/** 序列化画布 SVG 时的可选设置 */
export interface SerializeCanvasSvgOptions {
  /**
   * 是否保留元素上的归因角标(「我 / AI」标记及其归因描边)。
   * 默认不保留: 导出内容用于文档插入与汇报演示, 角标属于画布上的协作查看态。
   */
  readonly includeAttributionBadges?: boolean
  /** 取景区域; 缺省时沿用画布 SVG 自身的 viewBox(完整画板) */
  readonly region?: ExportRegion
  /** 背景; 缺省与 'theme' 等价(保持画布所见的主题底色与网格) */
  readonly background?: ExportBackground
  /** 只保留这些元素(用于「仅导出选中」); 缺省保留全部 */
  readonly onlyElementIds?: readonly string[]
}

/** 导出 PNG 位图时的可选设置 */
export interface PngExportOptions extends SerializeCanvasSvgOptions {
  /** 位图倍率, 默认 2 倍 */
  readonly scale?: number
}

/**
 * 导出结果: 成功时带实际下载的文件名与内容, 失败时带面向用户的原因。
 * 四种导出统一返回该结构, 由界面据此弹出成功或失败提示, 失败不再被吞掉。
 */
export type ExportOutcome =
  | { readonly ok: true; readonly filename: string; readonly content: string }
  | { readonly ok: false; readonly filename: string; readonly reason: string }

/** 环境缺少文件下载能力时导出函数给出的原因 */
const DOWNLOAD_UNSUPPORTED_REASON = '当前环境不支持文件下载'
const DEFAULT_PNG_SCALE = 2

/** 把任意异常转成简短文字, 用于失败原因 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 执行一次导出并把结果收敛为 ExportOutcome:
 * 产出函数返回内容字符串表示成功, 返回 false 表示当前环境无法下载, 抛错则转成带原因的失败结果。
 */
function runExport(
  filename: string,
  produce: () => string | false,
  unsupportedReason: string = DOWNLOAD_UNSUPPORTED_REASON,
): ExportOutcome {
  try {
    const content = produce()
    return content === false
      ? { ok: false, filename, reason: unsupportedReason }
      : { ok: true, filename, content }
  } catch (error) {
    return { ok: false, filename, reason: describeError(error) }
  }
}

/**
 * 将画布 SVG 元素克隆并净化为独立可渲染的 SVG 字符串:
 * 移除选中框、缩放手柄、连接锚点、对齐参考线等瞬态交互叠加层, 仅保留背景与真实画布元素;
 * 归因角标默认同样移除, 仅在显式要求保留时留下。
 */
export function serializeCanvasSvg(
  svgElement: SVGSVGElement,
  options: SerializeCanvasSvgOptions = {},
): string {
  const clone = svgElement.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')

  // 清理编辑态瞬态层, 保证导出的矢量图干净纯粹
  const transientSelectors = [
    '[data-layer="selection"]',
    '[data-layer="guides"]',
    '[data-layer="dry-run-preview"]',
    '[data-layer="context-halo"]',
    '[data-layer="transient-highlight"]',
    '[data-layer="scene-frames"]',
    '[data-layer="streaming-ghosts"]',
    '[data-layer="change-receipt-glow"]',

    '[data-role="connection-preview"]',
    '[data-role="highlight-ring"]',
    '[data-role="focus-ring"]',
    '[data-role="connector-hit"]',
    '[data-role="transient-highlight-ring"]',
    '[data-role="lod-text-hit"]',
  ]
  // 归因角标整组移除: 组内同时含「我 / AI」小标签与元素外圈的归因描边
  if (options.includeAttributionBadges !== true) {
    transientSelectors.push('[data-role="attribution-badge"]')
  }
  for (const selector of transientSelectors) {
    for (const node of Array.from(clone.querySelectorAll(selector))) {
      node.remove()
    }
  }

  // 瞬态高亮期间的非目标元素弱化是编辑态样式,导出时精确回滚。
  // 不能比对 style 字符串:真实 Chromium 会省略默认的 ease,timing-function 的序列化结果因引擎而异;
  // 按 CSSOM 只移除弱化用到的两个属性,元素原有的其它内联样式继续保留。
  for (const node of Array.from(clone.querySelectorAll('[data-transient-dimmed]'))) {
    node.removeAttribute('data-transient-dimmed')
    if (!(node instanceof Element)) continue
    const { style } = node as Element & ElementCSSInlineStyle
    style.removeProperty('opacity')
    style.removeProperty('transition')
    if (style.length === 0) node.removeAttribute('style')
  }

  // 语义缩放(issue #200):导出恒定近景,按元数据回填全文与字号并还原 foreignObject 几何
  for (const node of Array.from(clone.querySelectorAll('[data-lod-full-text]'))) {
    const fullText = node.getAttribute('data-lod-full-text') ?? ''
    node.textContent = fullText
    const nearFontSize = node.getAttribute('data-lod-font-size')
    if (nearFontSize !== null && node instanceof HTMLElement) {
      node.style.fontSize = `${nearFontSize}px`
    }
    node.removeAttribute('data-lod-full-text')
    node.removeAttribute('data-lod-font-size')
  }
  for (const node of Array.from(clone.querySelectorAll('foreignObject[data-lod-scale]'))) {
    for (const key of ['x', 'y', 'width', 'height']) {
      const near = node.getAttribute(`data-lod-near-${key}`)
      if (near !== null) node.setAttribute(key, near)
      node.removeAttribute(`data-lod-near-${key}`)
    }
    // 远景放大层的 pointer-events 只服务于屏上交互, 还原近景后不应残留
    node.removeAttribute('pointer-events')
    node.removeAttribute('data-lod-scale')
  }

  // 远景连线的标签组不渲染,导出时按同一几何与主题色重建近景标签并还原线宽
  const LOD_CONNECTOR_ATTRS = [
    'data-lod-near-stroke-width',
    'data-lod-connector-label',
    'data-lod-connector-mid-x',
    'data-lod-connector-mid-y',
    'data-lod-connector-label-width',
    'data-lod-connector-label-bg',
    'data-lod-connector-label-border',
    'data-lod-connector-label-text',
  ]
  for (const line of Array.from(clone.querySelectorAll('[data-lod-near-stroke-width]'))) {
    const nearWidth = line.getAttribute('data-lod-near-stroke-width')
    if (nearWidth !== null) line.setAttribute('stroke-width', nearWidth)
    const label = line.getAttribute('data-lod-connector-label') ?? ''
    const midX = line.getAttribute('data-lod-connector-mid-x') ?? '0'
    const midY = line.getAttribute('data-lod-connector-mid-y') ?? '0'
    const width = line.getAttribute('data-lod-connector-label-width') ?? '0'
    if (label !== '' && line.parentElement !== null) {
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      group.setAttribute('data-role', 'connector-label-group')
      group.setAttribute('style', 'cursor: pointer;')
      const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      bg.setAttribute('data-role', 'connector-label-bg')
      bg.setAttribute('x', String(Number(midX) - Number(width) / 2))
      bg.setAttribute('y', String(Number(midY) - 20))
      bg.setAttribute('width', width)
      bg.setAttribute('height', '20')
      bg.setAttribute('rx', '6')
      bg.setAttribute('fill', line.getAttribute('data-lod-connector-label-bg') ?? '')
      bg.setAttribute('stroke', line.getAttribute('data-lod-connector-label-border') ?? '')
      bg.setAttribute('stroke-width', '1')
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
      text.setAttribute('data-role', 'connector-label')
      text.setAttribute('x', midX)
      text.setAttribute('y', String(Number(midY) - 6))
      text.setAttribute('text-anchor', 'middle')
      text.setAttribute('font-size', String(connectorLabelFont.fontSize))
      text.setAttribute('font-family', connectorLabelFont.fontFamily)
      text.setAttribute('font-weight', String(connectorLabelFont.fontWeight))
      text.setAttribute('fill', line.getAttribute('data-lod-connector-label-text') ?? '')
      text.textContent = label
      group.append(bg, text)
      line.after(group)
    }
    for (const attr of LOD_CONNECTOR_ATTRS) line.removeAttribute(attr)
  }

  applyExportLayout(clone, options)

  // 独立 XML / Image 解码环境下,<foreignObject> 内部 HTML 根节点必须显式声明 XHTML 命名空间,否则文本在真机导出 SVG/PNG 中不可见
  for (const foreignObject of Array.from(clone.querySelectorAll('foreignObject'))) {
    for (const child of Array.from(foreignObject.children)) {
      if (!child.getAttribute('xmlns')) {
        child.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml')
      }
    }
  }

  const serialized =
    typeof XMLSerializer !== 'undefined'
      ? new XMLSerializer().serializeToString(clone)
      : clone.outerHTML
  const withXhtml = serialized.replace(
    /<foreignObject\b([^>]*)>\s*<div(?![^>]*\bxmlns=)/g,
    '<foreignObject$1><div xmlns="http://www.w3.org/1999/xhtml"',
  )
  return `<?xml version="1.0" encoding="UTF-8"?>\n${withXhtml}`
}

/**
 * 在已净化的克隆 SVG 上应用取景、背景与元素过滤(issue #294)。
 * 三项都未指定时不做任何修改,导出结果与升级前完全一致。
 */
function applyExportLayout(clone: SVGSVGElement, options: SerializeCanvasSvgOptions): void {
  const { region, background, onlyElementIds } = options

  if (onlyElementIds !== undefined) {
    const keep = new Set(onlyElementIds)
    for (const node of Array.from(clone.querySelectorAll('[data-element-id]'))) {
      if (keep.has(node.getAttribute('data-element-id') ?? '')) continue
      // 节点外层还包着一层仅用于悬停的 <g data-hover-node-id>,一并移除
      const hoverWrapper = node.parentElement?.closest('[data-hover-node-id]')
      ;(hoverWrapper ?? node).remove()
    }
  }

  const backgroundRect = clone.querySelector('[data-role="canvas-background"]')
  const patternRect = clone.querySelector('rect[fill="url(#canvas-dot-grid)"]')
  if (background === 'transparent') {
    backgroundRect?.remove()
    patternRect?.remove()
  } else if (background === 'white') {
    backgroundRect?.setAttribute('fill', '#ffffff')
    patternRect?.remove()
  }

  // 只处理直接落在画布上的浅色字。深色实底节点及连线标签保留原配色。
  if (background === 'white' || background === 'transparent') {
    for (const label of clone.querySelectorAll<HTMLElement>('[data-role="element-label"]')) {
      const group = label.closest('[data-element-id]')
      const fill = group?.querySelector('rect,ellipse,polygon,path')?.getAttribute('fill')
      if (fill && fill !== 'none' && fill !== 'transparent') continue
      const ink = parseColor(label.style.color)
      if (!ink || contrastRatio(ink, [255, 255, 255]) >= 4.5) continue
      // 透明图片的粘贴底色未知，保留浅色字并用深色描边增强轮廓。
      if (background === 'white') label.style.color = '#1e293b'
      else label.style.textShadow = '0 0 1px #0f172a, 0 0 2px #0f172a, 0 0 3px #0f172a'
    }
  }

  if (region !== undefined) {
    const x = Math.round(region.x)
    const y = Math.round(region.y)
    const width = Math.max(1, Math.round(region.width))
    const height = Math.max(1, Math.round(region.height))
    clone.setAttribute('viewBox', `${x} ${y} ${width} ${height}`)
    clone.setAttribute('width', String(width))
    clone.setAttribute('height', String(height))
    // 取景超出画板时,主题底色与网格同步铺满整个取景区域,避免画板外出现透明空洞
    for (const rect of [
      clone.querySelector('[data-role="canvas-background"]'),
      clone.querySelector('rect[fill="url(#canvas-dot-grid)"]'),
    ]) {
      if (rect === null) continue
      rect.setAttribute('x', String(x))
      rect.setAttribute('y', String(y))
      rect.setAttribute('width', String(width))
      rect.setAttribute('height', String(height))
    }
  }
}

/** 取景计算用到的画板尺寸 */
export interface ExportBoardSize {
  readonly x?: number
  readonly y?: number
  readonly width: number
  readonly height: number
}

/** 自适应 / 仅选中取景时内容四周的留白 */
export const EXPORT_REGION_PADDING = 32
const MIN_EXPORT_SIDE = 64
/** PNG 单边像素上限:超过时自动降低倍率,避免浏览器创建超大位图失败 */
export const MAX_PNG_SIDE = 8192

/** 取景结果:区域与需要保留的元素(仅选中时) */
export interface ResolvedExportRegion {
  readonly region: ExportRegion
  readonly onlyElementIds?: readonly string[]
}

/**
 * 按取景范围计算导出区域:
 * - board:完整画板;
 * - content:全部元素包围盒 + 留白(画板外的内容不再被裁掉,内容很少时也不带大片空白);
 *   空画布回退为完整画板;
 * - selection:选中元素(含选中场景内的子元素、两端都在导出范围内的连线)包围盒 + 留白;
 *   没有可导出的选中元素时返回 null。
 */
export function computeExportRegion(
  document: CanvasDocument,
  mode: ExportRegionMode,
  selectedIds: readonly string[],
  board: ExportBoardSize,
  padding: number = EXPORT_REGION_PADDING,
): ResolvedExportRegion | null {
  const boardRegion: ExportRegion = {
    x: board.x ?? 0,
    y: board.y ?? 0,
    width: board.width,
    height: board.height,
  }
  if (mode === 'board') return { region: boardRegion }

  const elements = Object.values(document.elements)
  let included: CanvasElement[]
  if (mode === 'content') {
    included = elements
  } else {
    const selected = new Set(selectedIds)
    const nodeIds = new Set(
      elements
        .filter(
          (element) =>
            element.type !== 'connector' &&
            (selected.has(element.id) ||
              (element.sceneId !== undefined && selected.has(element.sceneId))),
        )
        .map((element) => element.id),
    )
    if (nodeIds.size === 0) return null
    included = elements.filter((element) =>
      element.type === 'connector'
        ? nodeIds.has(element.fromId) && nodeIds.has(element.toId)
        : nodeIds.has(element.id),
    )
  }

  // 与 ElementView 使用同一套路径、弧长中点和近景标签几何，不使用连线的占位坐标。
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  const include = (x: number, y: number, width: number, height: number) => {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + width)
    bottom = Math.max(bottom, y + height)
  }
  for (const el of included) {
    if (el.type !== 'connector') {
      include(el.position.x, el.position.y, el.size.width, el.size.height)
      continue
    }
    const from = document.elements[el.fromId]
    const to = document.elements[el.toId]
    if (!from || !to) continue
    const { bbox, mid } = resolveConnectorPath(
      el,
      computeConnectorPathPoints(from, to, el.fromAnchor, el.toAnchor),
    )
    include(bbox.x, bbox.y, bbox.width, bbox.height)
    if (el.text) {
      // 文字可超出 220px 的底框，按近景字号为长标签留足空间。
      const width = Math.max(36, el.text.length * 12 + 16)
      include(mid.x - width / 2, mid.y - 20, width, 20)
    }
  }
  if (!Number.isFinite(left)) return mode === 'content' ? { region: boardRegion } : null
  const x = Math.floor(left - padding)
  const y = Math.floor(top - padding)
  const region: ExportRegion = {
    x,
    y,
    width: Math.max(MIN_EXPORT_SIDE, Math.ceil(right + padding) - x),
    height: Math.max(MIN_EXPORT_SIDE, Math.ceil(bottom + padding) - y),
  }
  return mode === 'content'
    ? { region }
    : { region, onlyElementIds: included.map((element) => element.id) }
}

/** 按单边上限收敛 PNG 倍率 */
export function clampPngScale(width: number, height: number, scale: number): number {
  const longest = Math.max(1, width, height)
  return Math.min(scale > 0 ? scale : DEFAULT_PNG_SCALE, MAX_PNG_SIDE / longest)
}

/** 预览、下载和剪贴板共用最终像素尺寸，极窄边至少保留一个像素。 */
export function pngDimensions(width: number, height: number, requested: number) {
  const scale = clampPngScale(width, height, requested)
  return {
    scale,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** 将 CanvasDocument 序列化为格式化 JSON 文本 */
export function serializeCanvasDocumentJson(document: CanvasDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

/**
 * 触发浏览器文件下载。
 * 返回是否已把文件交给浏览器下载: 缺少 createObjectURL 的环境无法下载, 返回 false 让调用方据此回报失败。
 */
export function triggerTextFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): boolean {
  if (typeof window === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false
  }
  const blob = new Blob([content], { type: mimeType })
  const objectUrl = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = filename
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return true
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

/** 导出独立 SVG 矢量文件; 默认不含归因角标 */
export function exportCanvasAsSvg(
  svgElement: SVGSVGElement,
  title?: string,
  options: SerializeCanvasSvgOptions = {},
): ExportOutcome {
  const filename = `${sanitizeExportFilename(title)}.svg`
  return runExport(filename, () => {
    const content = serializeCanvasSvg(svgElement, options)
    return triggerTextFileDownload(content, filename, 'image/svg+xml;charset=utf-8')
      ? content
      : false
  })
}

/** 导出完整画布文档的 JSON 快照 */
export function exportCanvasAsJson(document: CanvasDocument, title?: string): ExportOutcome {
  const filename = `${sanitizeExportFilename(title ?? document.title)}.json`
  return runExport(filename, () => {
    const content = serializeCanvasDocumentJson(document)
    return triggerTextFileDownload(content, filename, 'application/json;charset=utf-8')
      ? content
      : false
  })
}

/** 构造并序列化脱敏故障复现包,供自动化 E2E 与 AI 评测回归集直接加载复现 */
export function serializeCanvasReproBundle(input: CreateReproBundleInput): string {
  const bundle: CanvasReproBundle = {
    kind: 'agentic-canvas-repro',
    version: 1,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    title: (input.title ?? input.document.title ?? '未命名画布').trim() || '未命名画布',
    document: input.document,
    transactions: input.transactions,
    selectedIds: input.selectedIds,
    ...(input.sessionEvents !== undefined ? { sessionEvents: input.sessionEvents } : {}),
  }
  return `${JSON.stringify(bundle, null, 2)}\n`
}

/** 解析并校验故障复现包结构合法性 */
export function parseCanvasReproBundle(raw: string): CanvasReproBundle {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(
      `故障复现包 JSON 解析失败: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('故障复现包顶层必须为 JSON 对象')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.kind !== 'agentic-canvas-repro' || obj.version !== 1) {
    throw new Error('不支持的故障复现包格式或版本（期望 agentic-canvas-repro v1）')
  }
  if (typeof obj.document !== 'object' || obj.document === null || Array.isArray(obj.document)) {
    throw new Error('故障复现包缺少有效的 document 字段')
  }
  if (!Array.isArray(obj.transactions)) {
    throw new Error('故障复现包缺少有效的 transactions 数组')
  }
  if (!Array.isArray(obj.selectedIds)) {
    throw new Error('故障复现包缺少有效的 selectedIds 数组')
  }
  return obj as unknown as CanvasReproBundle
}

export function exportCanvasReproBundle(
  input: CreateReproBundleInput,
  title?: string,
): ExportOutcome {
  const filename = `${sanitizeExportFilename(title ?? input.title ?? input.document.title, 'repro')}.repro.json`
  return runExport(filename, () => {
    const content = serializeCanvasReproBundle({ ...input, title: title ?? input.title })
    return triggerTextFileDownload(content, filename, 'application/json;charset=utf-8')
      ? content
      : false
  })
}

/**
 * 把画布 SVG 栅格化到离屏 <canvas>(PNG 导出与复制到剪贴板共用)。
 * 取景区域、背景与倍率由 options 决定;未指定时与升级前一致:1200 × 800 画板、白色垫底、2 倍。
 * 失败原因文案保持不变,便于既有提示与测试沿用。
 */
async function renderCanvasPng(
  svgElement: SVGSVGElement,
  options: PngExportOptions,
): Promise<
  | { readonly ok: true; readonly canvas: HTMLCanvasElement }
  | { readonly ok: false; readonly reason: string }
> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return { ok: false, reason: '当前环境不支持生成图像' }
  }

  let svgMarkup: string
  try {
    svgMarkup = serializeCanvasSvg(svgElement, options)
  } catch (error) {
    return { ok: false, reason: describeError(error) }
  }

  const widthAttr = options.region?.width ?? (Number(svgElement.getAttribute('width')) || 1200)
  const heightAttr = options.region?.height ?? (Number(svgElement.getAttribute('height')) || 800)
  const dimensions = pngDimensions(widthAttr, heightAttr, options.scale ?? DEFAULT_PNG_SCALE)
  const canvas = document.createElement('canvas')
  canvas.width = dimensions.width
  canvas.height = dimensions.height
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (ctx === null) {
    return { ok: false, reason: '浏览器无法创建图像画布' }
  }

  // Chromium 中通过 blob: URL 加载含 <foreignObject> 的 SVG 会污染 <canvas> 触发 SecurityError,
  // 改用 UTF-8 编码的同源内联 data:image/svg+xml URL 确保 canvas.toDataURL('image/png') 正常导出
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`

  return await new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        // 透明背景不垫底色;其余情况与升级前一致先铺白底,再绘制含主题底色的 SVG
        if (options.background !== 'transparent') {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve({ ok: true, canvas })
      } catch (error) {
        resolve({ ok: false, reason: `生成图像时出错：${describeError(error)}` })
      }
    }
    img.onerror = () => {
      resolve({ ok: false, reason: '浏览器无法解码画布图像' })
    }
    img.src = dataUrl
  })
}

/**
 * 导出高清 PNG 位图(默认 2 倍倍率)。
 * 成功时返回 PNG 数据地址; 任何一步失败(环境不支持生成图像、无法创建图像画布、
 * 画布图像解码失败、绘制或编码抛错)都返回带原因的失败结果, 不再静默回落为不下载。
 * 默认不含归因角标, 与 SVG 导出共用同一份序列化逻辑。
 */
export async function exportCanvasAsPng(
  svgElement: SVGSVGElement,
  title?: string,
  options: PngExportOptions = {},
): Promise<ExportOutcome> {
  const filename = `${sanitizeExportFilename(title)}.png`
  const rendered = await renderCanvasPng(svgElement, options)
  if (!rendered.ok) return { ok: false, filename, reason: rendered.reason }
  try {
    const pngUrl = rendered.canvas.toDataURL('image/png')
    const anchor = document.createElement('a')
    anchor.href = pngUrl
    anchor.download = filename
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return { ok: true, filename, content: pngUrl }
  } catch (error) {
    return { ok: false, filename, reason: `生成图像时出错：${describeError(error)}` }
  }
}

/** 复制到剪贴板的结果 */
export type ClipboardCopyOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: string }

/**
 * 把画布按当前导出设置栅格化为 PNG 并写入系统剪贴板,可直接粘贴进文档或聊天(issue #294)。
 * 浏览器不支持图片剪贴板、页面未获剪贴板权限或编码失败时返回带原因的失败结果。
 */
export async function copyCanvasPngToClipboard(
  svgElement: SVGSVGElement,
  options: PngExportOptions = {},
): Promise<ClipboardCopyOutcome> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (
    clipboard === undefined ||
    typeof clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return { ok: false, reason: '当前浏览器不支持复制图片，请改用「导出 PNG」' }
  }
  const rendered = await renderCanvasPng(svgElement, options)
  if (!rendered.ok) return rendered
  const blob = await new Promise<Blob | null>((resolve) => {
    const timeout = setTimeout(() => resolve(null), 10000)
    const finish = (value: Blob | null) => {
      clearTimeout(timeout)
      resolve(value)
    }
    try {
      rendered.canvas.toBlob(finish, 'image/png')
    } catch {
      finish(null)
    }
  })
  if (blob === null) return { ok: false, reason: '生成图像时出错' }
  try {
    await clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: `浏览器拒绝写入剪贴板：${describeError(error)}` }
  }
}
