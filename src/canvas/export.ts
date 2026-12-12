/**
 * 画布导出工具: 支持导出独立可浏览的 SVG 矢量文件与完整 CanvasDocument JSON 文件
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 */

import type { CanvasDocument, CanvasElement } from '../shared/element'
import { computeBoundingBox, computeConnectorPathPoints } from '../shared/geometry'
import type { AttributedTransaction } from '../shared/transaction'
import { ATTRIBUTION_PALETTE, formatAttributionBadge, type ElementAttribution } from './attribution'
import { polylineMidpoint } from './renderer/connectorPath'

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
   * 是否保留元素上的归因角标(「我 / AI」标记)。
   * 默认不保留: 导出内容用于文档插入与汇报演示, 角标属于画布上的协作查看态。
   */
  readonly includeAttributionBadges?: boolean
  /** 当实时画布关闭归因角标、但导出显式勾选保留归因角标时，用于在克隆 SVG 上按需补绘角标 */
  readonly attributions?: Readonly<Record<string, ElementAttribution>>
  readonly elements?: Readonly<Record<string, CanvasElement>>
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
    '[data-role="connection-preview"]',
    '[data-role="highlight-ring"]',
    '[data-role="focus-ring"]',
    '[data-role="connector-hit"]',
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

  // 当实时画布处于纯净模式但导出显式勾选保留归因角标时，在克隆 SVG 上按需补绘角标
  if (
    options.includeAttributionBadges === true &&
    options.attributions !== undefined &&
    options.elements !== undefined
  ) {
    const svgNs = 'http://www.w3.org/2000/svg'
    const doc = svgElement.ownerDocument
    for (const elemGroup of Array.from(clone.querySelectorAll('[data-element-id]'))) {
      if (elemGroup.querySelector('[data-role="attribution-badge"]') !== null) continue
      const id = elemGroup.getAttribute('data-element-id')
      if (id === null) continue
      const attribution = options.attributions[id]
      const element = options.elements[id]
      if (attribution === undefined || element === undefined || element.type === 'scene') continue

      const palette = ATTRIBUTION_PALETTE[attribution.kind]
      const label = formatAttributionBadge(attribution)
      const badgeWidth = Math.max(24, label.length * 7 + 12)
      const badgeHeight = 16
      let badgeX: number
      let badgeY: number
      if (element.type === 'connector') {
        const fromEl = options.elements[element.fromId]
        const toEl = options.elements[element.toId]
        if (fromEl === undefined || toEl === undefined) continue
        const pts = computeConnectorPathPoints(
          fromEl,
          toEl,
          element.fromAnchor ?? 'auto',
          element.toAnchor ?? 'auto',
        )
        const mid = polylineMidpoint(pts)
        badgeX = mid.x - badgeWidth / 2
        badgeY = mid.y + 4
      } else {
        const bbox = computeBoundingBox(element.position, element.size)
        badgeX = bbox.x + bbox.width - badgeWidth + 4
        badgeY = bbox.y - 9
      }

      const badgeGroup = doc.createElementNS(svgNs, 'g')
      badgeGroup.setAttribute('data-role', 'attribution-badge')
      badgeGroup.setAttribute('data-attribution', attribution.kind)
      badgeGroup.setAttribute('pointer-events', 'none')

      const badgeRect = doc.createElementNS(svgNs, 'rect')
      badgeRect.setAttribute('x', String(badgeX))
      badgeRect.setAttribute('y', String(badgeY))
      badgeRect.setAttribute('width', String(badgeWidth))
      badgeRect.setAttribute('height', String(badgeHeight))
      badgeRect.setAttribute('rx', '8')
      badgeRect.setAttribute('fill', palette.badgeBg)
      badgeRect.setAttribute('stroke', '#ffffff')
      badgeRect.setAttribute('stroke-width', '1.2')

      const badgeText = doc.createElementNS(svgNs, 'text')
      badgeText.setAttribute('x', String(badgeX + badgeWidth / 2))
      badgeText.setAttribute('y', String(badgeY + 11.5))
      badgeText.setAttribute('text-anchor', 'middle')
      badgeText.setAttribute('font-size', '9.5')
      badgeText.setAttribute('font-weight', '700')
      badgeText.setAttribute('fill', palette.badgeText)
      badgeText.textContent = label

      badgeGroup.appendChild(badgeRect)
      badgeGroup.appendChild(badgeText)
      elemGroup.appendChild(badgeGroup)
    }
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
