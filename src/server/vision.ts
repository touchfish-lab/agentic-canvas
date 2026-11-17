/**
 * 可选 VLM 分析 provider:OpenAI-compatible chat/completions + image_url。
 *
 * 没有配置时返回 503;客户端会降级到本地 heuristic。
 * 这是插件 adapter,不是训练/内置视觉模型。
 */

import { handleImageProxy } from './image-proxy.js'

export interface VisionOptions {
  readonly apiKey?: string
  readonly baseURL?: string
  readonly model?: string
  readonly timeoutMs?: number
}

export interface VisionDirection {
  readonly composition?: 'left' | 'center' | 'right' | 'split' | 'bottom'
  readonly typography?: 'display' | 'serif' | 'condensed' | 'sports' | 'cinematic' | 'tech'
  readonly titleFill?: 'solid' | 'gold' | 'silver'
  readonly imageTreatment?: 'none' | 'noir' | 'sepia' | 'cinematic'
  readonly accent?: string
  readonly background?: string
  readonly text?: string
  readonly muted?: string
  readonly overlay?: string
}

const PROMPT = `你是海报 art director。只输出 JSON,不要 markdown:
{
  "composition": "left|center|right|split|bottom",
  "typography": "display|serif|condensed|sports|cinematic|tech",
  "titleFill": "solid|gold|silver",
  "imageTreatment": "none|noir|sepia|cinematic",
  "accent": "#RRGGBB",
  "background": "#RRGGBB",
  "text": "#RRGGBB",
  "muted": "#RRGGBB",
  "overlay": "rgba(...)",
  "caption": "一句话描述参考图",
  "confidence": 0.0,
  "rationale": ["依据1", "依据2"]
}`

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function allowed<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : undefined
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function parseDirection(raw: unknown): {
  artDirection: VisionDirection
  caption?: string
  confidence?: number
  rationale: string[]
} {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('VLM 返回不是 JSON 对象')
  }
  const record = raw as Record<string, unknown>
  const artDirection: VisionDirection = {
    ...(allowed(record.composition, ['left', 'center', 'right', 'split', 'bottom'] as const) ===
    undefined
      ? {}
      : {
          composition: allowed(record.composition, [
            'left',
            'center',
            'right',
            'split',
            'bottom',
          ] as const),
        }),
    ...(allowed(record.typography, [
      'display',
      'serif',
      'condensed',
      'sports',
      'cinematic',
      'tech',
    ] as const) === undefined
      ? {}
      : {
          typography: allowed(record.typography, [
            'display',
            'serif',
            'condensed',
            'sports',
            'cinematic',
            'tech',
          ] as const),
        }),
    ...(allowed(record.titleFill, ['solid', 'gold', 'silver'] as const) === undefined
      ? {}
      : { titleFill: allowed(record.titleFill, ['solid', 'gold', 'silver'] as const) }),
    ...(allowed(record.imageTreatment, ['none', 'noir', 'sepia', 'cinematic'] as const) ===
    undefined
      ? {}
      : {
          imageTreatment: allowed(record.imageTreatment, [
            'none',
            'noir',
            'sepia',
            'cinematic',
          ] as const),
        }),
    ...(stringField(record.accent) === undefined ? {} : { accent: stringField(record.accent) }),
    ...(stringField(record.background) === undefined
      ? {}
      : { background: stringField(record.background) }),
    ...(stringField(record.text) === undefined ? {} : { text: stringField(record.text) }),
    ...(stringField(record.muted) === undefined ? {} : { muted: stringField(record.muted) }),
    ...(stringField(record.overlay) === undefined ? {} : { overlay: stringField(record.overlay) }),
  }
  if (Object.keys(artDirection).length === 0) throw new Error('VLM 没有返回可用 artDirection')
  return {
    artDirection,
    ...(stringField(record.caption) === undefined ? {} : { caption: stringField(record.caption) }),
    ...(typeof record.confidence === 'number' && Number.isFinite(record.confidence)
      ? { confidence: Math.min(1, Math.max(0, record.confidence)) }
      : {}),
    rationale: Array.isArray(record.rationale)
      ? record.rationale.filter((item): item is string => typeof item === 'string').slice(0, 5)
      : [],
  }
}

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const raw = fenced?.[1] ?? text
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('VLM 文本里没有 JSON')
  return JSON.parse(raw.slice(start, end + 1)) as unknown
}

export async function handleVision(request: Request, options: VisionOptions): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: '只支持 POST' })
  if (options.apiKey === undefined || options.apiKey === '') {
    return json(503, { error: '未配置 VISION_API_KEY / OPENAI_API_KEY' })
  }
  if (options.model === undefined || options.model === '') {
    return json(503, { error: '未配置 VISION_MODEL(或 OPENAI_MODEL)' })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(400, { error: '请求体不是合法 JSON' })
  }
  const imageUrl =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { imageUrl?: unknown }).imageUrl === 'string'
      ? (body as { imageUrl: string }).imageUrl.trim()
      : ''
  if (imageUrl === '' || !/^https?:\/\//i.test(imageUrl)) {
    return json(400, { error: 'imageUrl 必须是 http(s) URL' })
  }
  try {
    const imageResponse = await handleImageProxy(imageUrl)
    if (!imageResponse.ok) throw new Error(`参考图读取失败: HTTP ${imageResponse.status}`)
    const contentType = imageResponse.headers.get('content-type') ?? 'image/jpeg'
    const bytes = new Uint8Array(await imageResponse.arrayBuffer())
    const dataUrl = `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`
    const baseURL = (options.baseURL ?? 'https://api.openai.com/v1').replace(/\/$/, '')
    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model: options.model,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          { role: 'system', content: PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: '分析这张参考海报,给出可执行的 artDirection。' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 45_000),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(
        `VLM HTTP ${response.status}${detail === '' ? '' : `: ${detail.slice(0, 300)}`}`,
      )
    }
    const payload = (await response.json()) as {
      choices?: { message?: { content?: unknown } }[]
    }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string') throw new Error('VLM 没有返回文本内容')
    const parsed = parseDirection(extractJson(content))
    return json(200, {
      provider: 'remote-vlm',
      model: options.model,
      ...parsed,
    })
  } catch (error) {
    return json(502, { error: error instanceof Error ? error.message : String(error) })
  }
}
