/** 参考图启发式分析:只做可验证的像素统计,不冒充视觉模型。 */

import type { EditorialArtDirection } from '../layout/types'

export interface ReferenceAnalysis {
  readonly width: number
  readonly height: number
  readonly aspect: number
  readonly brightness: number
  readonly saturation: number
  readonly palette: readonly string[]
  readonly heuristic: true
}

export interface ReferenceDirection {
  readonly artDirection: EditorialArtDirection
  readonly rationale: readonly string[]
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value))
}

function channel(value: number): number {
  return Math.round(clamp(value / 255) * 255)
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => channel(value).toString(16).padStart(2, '0')).join('')}`
}

function luminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  return max === 0 ? 0 : (max - min) / max
}

function hue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === min) return 0
  const d = max - min
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (((raw * 60) % 360) + 360) % 360
}

export function analyzeReferencePixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): ReferenceAnalysis {
  if (width <= 0 || height <= 0 || pixels.length < width * height * 4) {
    throw new Error('参考图像素为空或尺寸不匹配')
  }
  let r = 0
  let g = 0
  let b = 0
  let count = 0
  let colorful = { score: -1, r: 255, g: 255, b: 255 }
  const buckets = new Map<string, { count: number; r: number; g: number; b: number }>()
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4096)))
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const index = (y * width + x) * 4
      const alpha = pixels[index + 3] ?? 255
      if (alpha < 32) continue
      const pr = pixels[index] ?? 0
      const pg = pixels[index + 1] ?? 0
      const pb = pixels[index + 2] ?? 0
      r += pr
      g += pg
      b += pb
      count += 1
      const sat = saturation(pr, pg, pb)
      const lum = luminance(pr, pg, pb)
      const score = sat * (0.4 + lum)
      if (score > colorful.score) colorful = { score, r: pr, g: pg, b: pb }
      const key = `${pr >> 5}-${pg >> 5}-${pb >> 5}`
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 }
      bucket.count += 1
      bucket.r += pr
      bucket.g += pg
      bucket.b += pb
      buckets.set(key, bucket)
    }
  }
  if (count === 0) throw new Error('参考图没有可用像素')
  const avg = { r: r / count, g: g / count, b: b / count }
  const palette = [...buckets.values()]
    .sort((a, c) => c.count - a.count)
    .slice(0, 5)
    .map((bucket) => hex(bucket.r / bucket.count, bucket.g / bucket.count, bucket.b / bucket.count))
  return {
    width,
    height,
    aspect: width / height,
    brightness: luminance(avg.r, avg.g, avg.b),
    saturation: saturation(avg.r, avg.g, avg.b),
    palette: [
      ...new Set([hex(avg.r, avg.g, avg.b), ...palette, hex(colorful.r, colorful.g, colorful.b)]),
    ].slice(0, 6),
    heuristic: true,
  }
}

function isWarm(hexValue: string): boolean {
  const r = parseInt(hexValue.slice(1, 3), 16)
  const g = parseInt(hexValue.slice(3, 5), 16)
  const b = parseInt(hexValue.slice(5, 7), 16)
  const h = hue(r, g, b)
  return h < 65 || h > 330
}

export function suggestReferenceDirection(analysis: ReferenceAnalysis): ReferenceDirection {
  const dark = analysis.brightness < 0.48
  const lowColor = analysis.saturation < 0.18
  const accent = analysis.palette[1] ?? analysis.palette[0] ?? '#2dd4bf'
  const warm = isWarm(accent)
  const composition: EditorialArtDirection['composition'] =
    analysis.aspect < 0.82 ? 'bottom' : analysis.aspect > 1.35 ? 'split' : 'center'
  const titleFill: EditorialArtDirection['titleFill'] = dark ? (warm ? 'gold' : 'silver') : 'solid'
  const imageTreatment: EditorialArtDirection['imageTreatment'] =
    lowColor && dark ? 'noir' : dark ? 'cinematic' : 'none'
  const rationale = [
    `aspect=${analysis.aspect.toFixed(2)} → ${composition}`,
    `brightness=${analysis.brightness.toFixed(2)} → ${dark ? 'dark' : 'light'} palette`,
    `saturation=${analysis.saturation.toFixed(2)} → ${imageTreatment}`,
    `accent=${accent} → ${titleFill}`,
  ]
  return {
    artDirection: {
      accent,
      background: dark ? '#050b16' : '#f8fafc',
      text: dark ? '#ffffff' : '#0f172a',
      muted: dark ? '#94a3b8' : '#64748b',
      overlay: dark ? 'rgba(3, 8, 18, 0.55)' : 'rgba(255, 255, 255, 0.55)',
      typography: analysis.aspect < 0.82 ? 'cinematic' : 'sports',
      composition,
      titleFill,
      imageTreatment,
    },
    rationale,
  }
}

/** 浏览器端读取浏览器代理后的图片,缩到 64px 再统计。 */
export async function decodeReferencePixels(
  imageUrl: string,
): Promise<{ pixels: Uint8ClampedArray; width: number; height: number }> {
  const response = await fetch(`/api/image?url=${encodeURIComponent(imageUrl)}`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`参考图读取失败: HTTP ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob())
  const scale = Math.min(1, 64 / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) throw new Error('浏览器不支持 canvas 参考图分析')
  context.drawImage(bitmap, 0, 0, width, height)
  const data = context.getImageData(0, 0, width, height)
  return { pixels: data.data, width, height }
}
