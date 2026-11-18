/**
 * 画布导出工具: 支持导出独立可浏览的 SVG 矢量文件与完整 CanvasDocument JSON 文件
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 */

import type { CanvasDocument } from '../shared/element'
import type { AttributedTransaction } from '../shared/transaction'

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

/**
 * 将画布 SVG 元素克隆并净化为独立可渲染的 SVG 字符串:
 * 移除选中框、缩放手柄、连接锚点、对齐参考线等瞬态交互叠加层, 仅保留背景与真实画布元素。
 */
export function serializeCanvasSvg(svgElement: SVGSVGElement): string {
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
  for (const selector of transientSelectors) {
    for (const node of Array.from(clone.querySelectorAll(selector))) {
      node.remove()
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

/** 触发浏览器文件下载(测试环境缺少 createObjectURL 时安全静默返回文本负载) */
export function triggerTextFileDownload(content: string, filename: string, mimeType: string): void {
  if (typeof window === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return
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
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

export function exportCanvasAsSvg(svgElement: SVGSVGElement, title?: string): string {
  const content = serializeCanvasSvg(svgElement)
  const filename = `${sanitizeExportFilename(title)}.svg`
  triggerTextFileDownload(content, filename, 'image/svg+xml;charset=utf-8')
  return content
}

export function exportCanvasAsJson(document: CanvasDocument, title?: string): string {
  const content = serializeCanvasDocumentJson(document)
  const filename = `${sanitizeExportFilename(title ?? document.title)}.json`
  triggerTextFileDownload(content, filename, 'application/json;charset=utf-8')
  return content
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

export function exportCanvasReproBundle(input: CreateReproBundleInput, title?: string): string {
  const content = serializeCanvasReproBundle({ ...input, title: title ?? input.title })
  const filename = `${sanitizeExportFilename(title ?? input.title ?? input.document.title, 'repro')}.repro.json`
  triggerTextFileDownload(content, filename, 'application/json;charset=utf-8')
  return content
}

/**
 * 导出高清 PNG 位图(默认 2 倍倍率)。
 * 在无真实 Canvas 2D/Image 解码能力测试环境下安全返回净化后的 SVG 字符串。
 */
export async function exportCanvasAsPng(
  svgElement: SVGSVGElement,
  title?: string,
  scale: number = 2,
): Promise<string> {
  const svgMarkup = serializeCanvasSvg(svgElement)
  const filename = `${sanitizeExportFilename(title)}.png`
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return svgMarkup
  }

  const widthAttr = Number(svgElement.getAttribute('width')) || 1200
  const heightAttr = Number(svgElement.getAttribute('height')) || 800
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(widthAttr * scale))
  canvas.height = Math.max(1, Math.round(heightAttr * scale))
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (ctx === null) {
    return svgMarkup
  }

  // Chromium 中通过 blob: URL 加载含 <foreignObject> 的 SVG 会污染 <canvas> 触发 SecurityError,
  // 改用 UTF-8 编码的同源内联 data:image/svg+xml URL 确保 canvas.toDataURL('image/png') 正常导出
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`

  return await new Promise<string>((resolve) => {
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
        resolve(pngUrl)
      } catch {
        resolve(svgMarkup)
      }
    }
    img.onerror = () => {
      resolve(svgMarkup)
    }
    img.src = dataUrl
  })
}
