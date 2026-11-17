/**
 * 本地 ComfyUI 图像生成适配器。
 *
 * 这是 provider 适配层,不是模型实现:
 * - workflow JSON 由本机提供,支持 {{PROMPT}}/{{NEGATIVE_PROMPT}}/{{WIDTH}}/{{HEIGHT}};
 * - 服务端 POST /prompt,轮询 /history,再 GET /view 取图;
 * - 生成图落到同源资产目录,返回 /api/generated/... URL。
 */

import { readFile } from 'node:fs/promises'
import { saveGeneratedAsset } from './generated-assets.js'

export interface ImageGenerationConfig {
  readonly baseURL?: string
  readonly workflowPath?: string
  readonly timeoutMs?: number
}

export interface GenerateImageInput {
  readonly prompt: string
  readonly negativePrompt?: string
  readonly width: number
  readonly height: number
}

const MAX_PROMPT = 1200
const MAX_POLL_MS = 180_000
const POLL_INTERVAL_MS = 600
const MAX_IMAGE_BYTES = 12 * 1024 * 1024

interface ComfyImage {
  readonly filename: string
  readonly subfolder?: string
  readonly type?: string
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function parseBaseURL(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('COMFYUI_BASE_URL 必须是 http(s)')
  }
  return url.toString().replace(/\/$/, '')
}

function inject(value: unknown, input: GenerateImageInput): unknown {
  if (Array.isArray(value)) return value.map((item) => inject(item, input))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        inject(item, input),
      ]),
    )
  }
  if (typeof value !== 'string') return value
  if (value === '{{PROMPT}}') return input.prompt
  if (value === '{{NEGATIVE_PROMPT}}') return input.negativePrompt ?? ''
  if (value === '{{WIDTH}}') return input.width
  if (value === '{{HEIGHT}}') return input.height
  return value
    .replaceAll('{{PROMPT}}', input.prompt)
    .replaceAll('{{NEGATIVE_PROMPT}}', input.negativePrompt ?? '')
    .replaceAll('{{WIDTH}}', String(input.width))
    .replaceAll('{{HEIGHT}}', String(input.height))
}

function parseInput(body: unknown): GenerateImageInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body 必须是对象'
  const record = body as Record<string, unknown>
  const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : ''
  if (prompt === '') return 'prompt 必须是非空字符串'
  if (prompt.length > MAX_PROMPT) return `prompt 不能超过 ${MAX_PROMPT} 字符`
  const width = Number(record.width)
  const height = Number(record.height)
  if (!Number.isInteger(width) || !Number.isInteger(height)) return 'width/height 必须是整数'
  if (width < 256 || width > 2048 || height < 256 || height > 2048) {
    return 'width/height 必须在 256-2048'
  }
  if (width % 8 !== 0 || height % 8 !== 0) return 'width/height 必须是 8 的倍数'
  if (record.negativePrompt !== undefined && typeof record.negativePrompt !== 'string') {
    return 'negativePrompt 必须是字符串'
  }
  return {
    prompt,
    width,
    height,
    ...(typeof record.negativePrompt === 'string' && record.negativePrompt !== ''
      ? { negativePrompt: record.negativePrompt.slice(0, 800) }
      : {}),
  }
}

async function waitForImage(
  baseURL: string,
  promptId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<ComfyImage> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const response = await fetchImpl(`${baseURL}/history/${encodeURIComponent(promptId)}`, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`ComfyUI history HTTP ${response.status}`)
    const payload = (await response.json()) as Record<string, unknown>
    const entry = payload[promptId]
    if (typeof entry === 'object' && entry !== null) {
      const outputs = (entry as { outputs?: unknown }).outputs
      if (typeof outputs === 'object' && outputs !== null) {
        for (const output of Object.values(outputs as Record<string, unknown>)) {
          if (typeof output !== 'object' || output === null) continue
          const images = (output as { images?: unknown }).images
          if (!Array.isArray(images) || images.length === 0) continue
          const first = images[0]
          if (typeof first !== 'object' || first === null) continue
          const image = first as Record<string, unknown>
          if (typeof image.filename === 'string' && image.filename !== '') {
            return {
              filename: image.filename,
              ...(typeof image.subfolder === 'string' ? { subfolder: image.subfolder } : {}),
              ...(typeof image.type === 'string' ? { type: image.type } : {}),
            }
          }
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  throw new Error('ComfyUI 生成超时')
}

export async function handleImageGeneration(
  request: Request,
  config: ImageGenerationConfig,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: '只支持 POST' })
  if (config.baseURL === undefined || config.baseURL === '') {
    return json(503, { error: '未配置 COMFYUI_BASE_URL;请先启动本地 ComfyUI' })
  }
  if (config.workflowPath === undefined || config.workflowPath === '') {
    return json(503, { error: '未配置 COMFYUI_WORKFLOW_PATH;请提供 API 格式 workflow JSON' })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(400, { error: '请求体不是合法 JSON' })
  }
  const input = parseInput(body)
  if (typeof input === 'string') return json(400, { error: input })
  const baseURL = parseBaseURL(config.baseURL)
  let workflow: unknown
  try {
    workflow = JSON.parse(await readFile(config.workflowPath, 'utf8')) as unknown
  } catch (error) {
    return json(500, {
      error: `读取 ComfyUI workflow 失败: ${error instanceof Error ? error.message : String(error)}`,
    })
  }
  const fetchImpl = fetch
  const timeoutMs = Math.min(config.timeoutMs ?? MAX_POLL_MS, MAX_POLL_MS)
  try {
    const promptResponse = await fetchImpl(`${baseURL}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: inject(workflow, input),
        client_id: `canvas-${Date.now()}`,
      }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!promptResponse.ok) {
      throw new Error(`ComfyUI /prompt HTTP ${promptResponse.status}`)
    }
    const queued = (await promptResponse.json()) as { prompt_id?: unknown }
    if (typeof queued.prompt_id !== 'string' || queued.prompt_id === '') {
      throw new Error('ComfyUI 没有返回 prompt_id')
    }
    const image = await waitForImage(baseURL, queued.prompt_id, fetchImpl, timeoutMs)
    const query = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder ?? '',
      type: image.type ?? 'output',
    })
    const imageResponse = await fetchImpl(`${baseURL}/view?${query.toString()}`, {
      signal: AbortSignal.timeout(20_000),
    })
    if (!imageResponse.ok) throw new Error(`ComfyUI /view HTTP ${imageResponse.status}`)
    const contentType = (imageResponse.headers.get('content-type') ?? 'image/png')
      .split(';')[0]!
      .trim()
    const bytes = new Uint8Array(await imageResponse.arrayBuffer())
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('生成图超过 12MB')
    const asset = await saveGeneratedAsset(bytes, contentType)
    return json(200, {
      id: asset.id,
      url: asset.url,
      prompt: input.prompt,
      width: input.width,
      height: input.height,
    })
  } catch (error) {
    return json(502, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
