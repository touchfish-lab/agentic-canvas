/**
 * 画布导出工具: 支持导出独立可浏览的 SVG 矢量文件与完整 CanvasDocument JSON 文件
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 */

import type { CanvasDocument } from '../shared/element'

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

  return `<?xml version="1.0" encoding="UTF-8"?>\n${clone.outerHTML}`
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

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
  const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(svgBlob) : ''
  if (url === '') return svgMarkup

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
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(svgMarkup)
    }
    img.src = url
  })
}
