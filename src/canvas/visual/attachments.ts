/**
 * 本地附件读图插件:把图片转换成当前文本模型可读的 image_context。
 *
 * 注意:这不是 VLM。只输出尺寸/亮度/主色/构图建议,
 * 不识别人物、品牌、文字语义;不会调用任何额外模型。
 */

import type { AgentImage } from '../../shared/agent-runtime'
import {
  analyzeReferencePixels,
  suggestReferenceDirection,
  type ReferenceAnalysis,
} from './reference'

export interface AttachmentImageContext {
  readonly index: number
  readonly name?: string
  readonly analysis?: ReferenceAnalysis
  readonly artDirection?: ReturnType<typeof suggestReferenceDirection>['artDirection']
  readonly rationale?: readonly string[]
  readonly error?: string
}

export function formatImageContext(contexts: readonly AttachmentImageContext[]): string {
  if (contexts.length === 0) return ''
  const lines = [
    '[local_image_context]',
    '以下由本地像素插件生成,不是视觉模型;不能据此识别人物/品牌/文字含义。',
  ]
  for (const context of contexts) {
    const prefix = `图片 ${context.index + 1}${context.name === undefined ? '' : ` (${context.name})`}`
    if (context.analysis === undefined || context.artDirection === undefined) {
      lines.push(`${prefix}: 无法读取 (${context.error ?? 'unknown'})`)
      continue
    }
    const a = context.analysis
    lines.push(
      `${prefix}: ${a.width}x${a.height}, aspect=${a.aspect.toFixed(2)}, ` +
        `brightness=${a.brightness.toFixed(2)}, saturation=${a.saturation.toFixed(2)}, ` +
        `palette=${a.palette.join(', ')}`,
    )
    lines.push(
      `建议 artDirection: ${JSON.stringify(context.artDirection)}; 依据: ${(context.rationale ?? []).join('; ')}`,
    )
  }
  lines.push('[/local_image_context]')
  return lines.join('\n')
}

function bytesFromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function imageBitmap(image: AgentImage): Promise<ImageBitmap> {
  const bytes = bytesFromBase64(image.data)
  const blob = new Blob(
    [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
    {
      type: image.mediaType,
    },
  )
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob)
  // 兼容没有 createImageBitmap 的浏览器
  return await new Promise<ImageBitmap>((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img as unknown as ImageBitmap)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片解码失败'))
    }
    img.src = url
  })
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('图片读取超时')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function readOne(image: AgentImage, index: number): Promise<AttachmentImageContext> {
  try {
    const bitmap = await withTimeout(imageBitmap(image), 300)
    const scale = Math.min(1, 64 / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (context === null) throw new Error('浏览器不支持 canvas 图片读取')
    context.drawImage(bitmap as CanvasImageSource, 0, 0, width, height)
    const data = context.getImageData(0, 0, width, height)
    const analysis = analyzeReferencePixels(data.data, width, height)
    const direction = suggestReferenceDirection(analysis)
    return {
      index,
      ...(image.name === undefined ? {} : { name: image.name }),
      analysis,
      artDirection: direction.artDirection,
      rationale: direction.rationale,
    }
  } catch (error) {
    return {
      index,
      ...(image.name === undefined ? {} : { name: image.name }),
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function describeAgentImages(images: readonly AgentImage[]): Promise<string> {
  if (images.length === 0) return ''
  const contexts = await Promise.all(images.map((image, index) => readOne(image, index)))
  return formatImageContext(contexts)
}
