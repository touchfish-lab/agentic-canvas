/**
 * 画布导出工具: 支持导出独立可浏览的 SVG 矢量文件与完整 CanvasDocument JSON 文件
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 */

import type { CanvasDocument } from '../shared/element'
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

/** 序列化画布 SVG 时的可选设置 */
export interface SerializeCanvasSvgOptions {
  /**
   * 是否保留元素上的归因角标(「我 / AI」标记及其归因描边)。
   * 默认不保留: 导出内容用于文档插入与汇报演示, 角标属于画布上的协作查看态。
   */
  readonly includeAttributionBadges?: boolean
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
  const fail = (reason: string): ExportOutcome => ({ ok: false, filename, reason })
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return fail('当前环境不支持生成图像')
  }

  let svgMarkup: string
  try {
    svgMarkup = serializeCanvasSvg(svgElement, options)
  } catch (error) {
    return fail(describeError(error))
  }

  const scale = options.scale ?? DEFAULT_PNG_SCALE
  const widthAttr = Number(svgElement.getAttribute('width')) || 1200
  const heightAttr = Number(svgElement.getAttribute('height')) || 800
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(widthAttr * scale))
  canvas.height = Math.max(1, Math.round(heightAttr * scale))
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (ctx === null) {
    return fail('浏览器无法创建图像画布')
  }

  // Chromium 中通过 blob: URL 加载含 <foreignObject> 的 SVG 会污染 <canvas> 触发 SecurityError,
  // 改用 UTF-8 编码的同源内联 data:image/svg+xml URL 确保 canvas.toDataURL('image/png') 正常导出
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`

  return await new Promise<ExportOutcome>((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        const pngUrl = canvas.toDataURL('image/png')
        const anchor = document.createElement('a')
        anchor.href = pngUrl
        anchor.download = filename
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        resolve({ ok: true, filename, content: pngUrl })
      } catch (error) {
        resolve(fail(`生成图像时出错：${describeError(error)}`))
      }
    }
    img.onerror = () => {
      resolve(fail('浏览器无法解码画布图像'))
    }
    img.src = dataUrl
  })
}
