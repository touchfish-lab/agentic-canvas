/**
 * 真实 provider 的服务端面向对象代理与流式响应缓存协调器：
 * - 浏览器只请求同源 `/api/*`，API key 仅驻留于服务端；
 * - `LlmCacheCoordinator` 独立负责请求 SHA-256 哈希、JSON/SSE 流完整性守卫、分帧流式回放与命中耗时统计；
 * - `ProviderProxyController` 负责协议鉴权注入、上游转发与缓存协调器组合。
 */

import { createHash } from 'node:crypto'
import type { LlmCacheRepository } from './db/repositories.js'

export type ProviderFetch = (url: string, init: RequestInit) => Promise<Response>

export interface ProviderProxyOptions {
  readonly openaiKey?: string
  readonly anthropicKey?: string
  readonly openaiBaseURL?: string
  readonly anthropicBaseURL?: string
  readonly fetchImpl?: ProviderFetch
  /** 可选 SQLite LLM 响应缓存仓储 */
  readonly llmCache?: LlmCacheRepository
  /** 是否开启响应缓存（支持布尔常量或运行时动态开关函数） */
  readonly cacheEnabled?: boolean | (() => boolean)
  /** 缓存 TTL（毫秒，默认 24 小时） */
  readonly cacheTtlMs?: number
  /** 每次参与缓存判定时的命中/未命中回调（用于累计命中率统计） */
  readonly onCacheOutcome?: (hit: boolean) => void
}

const OPENAI_BASE = 'https://api.openai.com/v1'
const ANTHROPIC_BASE = 'https://api.anthropic.com/v1'
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const MAX_CACHED_BODY_BYTES = 2 * 1024 * 1024

interface CachedProxyPayload {
  readonly status: number
  readonly statusText: string
  readonly contentType: string
  readonly bodyText: string
  readonly upstreamLatencyMs?: number
}

export interface LlmCacheWriteMeta {
  readonly cacheKey: string
  readonly protocol: string
  readonly model: string
  readonly requestHash: string
  readonly status: number
  readonly statusText: string
  readonly contentType: string
  readonly upstreamLatencyMs: number
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function proxyUrl(requestURL: string, base: string, prefix: string): string {
  const path = new URL(requestURL).pathname
  return `${base}${path.slice(prefix.length)}`
}

function extractModelName(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { model?: unknown }
    if (typeof parsed.model === 'string' && parsed.model.trim() !== '') {
      return parsed.model.trim()
    }
  } catch {
    // 非 JSON 请求体忽略模型字段提取
  }
  return 'unknown'
}

/**
 * 校验上游 JSON 或 SSE 流响应是否完整且无流内错误帧，防止断流半截数据污染 SQLite 缓存。
 */
export function isCacheablePayload(contentType: string, bodyText: string): boolean {
  const trimmed = bodyText.trim()
  if (trimmed === '') return false
  const normalizedType = contentType.toLowerCase()

  if (normalizedType.includes('application/json')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed === null || typeof parsed !== 'object') return false
      if (!Array.isArray(parsed) && 'error' in parsed && (parsed as { error?: unknown }).error) {
        return false
      }
      return true
    } catch {
      return false
    }
  }

  if (normalizedType.includes('text/event-stream')) {
    const lines = bodyText.split(/\r?\n/)
    let dataLineCount = 0
    let jsonFrameCount = 0
    let hasDoneMarker = false
    let hasFinishReason = false
    let hasMessageStop = /^event:\s*message_stop\s*$/m.test(bodyText)

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line.startsWith('data:')) continue
      dataLineCount += 1
      const payload = line.slice('data:'.length).trim()
      if (payload === '') continue
      if (payload === '[DONE]') {
        hasDoneMarker = true
        continue
      }
      if (payload.startsWith('{') || payload.startsWith('[')) {
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>
          jsonFrameCount += 1
          if (parsed.error !== undefined && parsed.error !== null) return false
          if (parsed.type === 'error') return false
          if (parsed.type === 'message_stop') hasMessageStop = true
          if (Array.isArray(parsed.choices)) {
            for (const choice of parsed.choices) {
              if (
                choice !== null &&
                typeof choice === 'object' &&
                'finish_reason' in choice &&
                (choice as { finish_reason?: unknown }).finish_reason !== null &&
                (choice as { finish_reason?: unknown }).finish_reason !== undefined
              ) {
                hasFinishReason = true
              }
            }
          }
        } catch {
          // 若以 JSON 起始却解析失败，说明流在 JSON 帧中途断裂，拒绝缓存
          return false
        }
      }
    }

    if (dataLineCount === 0) return false
    if (jsonFrameCount > 0) {
      return hasDoneMarker || hasFinishReason || hasMessageStop
    }
    return true
  }

  return true
}

function createSseReplayStream(bodyText: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const segments = bodyText.split('\n\n')
  const frames: Uint8Array[] = []
  for (let i = 0; i < segments.length; i += 1) {
    const part = i < segments.length - 1 ? `${segments[i]!}\n\n` : segments[i]!
    if (part.length > 0) {
      frames.push(encoder.encode(part))
    }
  }
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= frames.length) {
        controller.close()
        return
      }
      controller.enqueue(frames[index]!)
      index += 1
    },
  })
}

/**
 * 大模型响应缓存协调器：封装缓存键派生、命中流式回放与上游流旁路录制。
 */
export class LlmCacheCoordinator {
  private readonly repository: LlmCacheRepository
  private readonly ttlMs: number
  private readonly maxBodyBytes: number

  constructor(
    repository: LlmCacheRepository,
    options?: { readonly ttlMs?: number; readonly maxBodyBytes?: number },
  ) {
    this.repository = repository
    this.ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS
    this.maxBodyBytes = options?.maxBodyBytes ?? MAX_CACHED_BODY_BYTES
  }

  public computeCacheKey(
    protocol: string,
    target: string,
    bodyText: string,
  ): { readonly cacheKey: string; readonly requestHash: string } {
    const requestHash = createHash('sha256')
      .update(`${protocol}\n${target}\n${bodyText}`)
      .digest('hex')
    return {
      cacheKey: `${protocol}:${requestHash}`,
      requestHash,
    }
  }

  public tryReplay(cacheKey: string, lookupStartedAt: number = Date.now()): Response | null {
    const cached = this.repository.getValidEntry(cacheKey)
    if (cached === null) return null
    try {
      const payload = JSON.parse(cached.responseJson) as CachedProxyPayload
      const replayElapsedMs = Math.max(0, Date.now() - lookupStartedAt)
      const headers = new Headers({
        'content-type': payload.contentType,
        'cache-control': 'no-cache',
        'x-agentic-cache': 'HIT',
        'x-agentic-cache-hits': String(cached.hitCount),
      })
      if (
        typeof payload.upstreamLatencyMs === 'number' &&
        Number.isFinite(payload.upstreamLatencyMs)
      ) {
        const savedMs = Math.max(0, Math.round(payload.upstreamLatencyMs - replayElapsedMs))
        headers.set('x-agentic-upstream-ms', String(Math.round(payload.upstreamLatencyMs)))
        headers.set('x-agentic-cache-saved-ms', String(savedMs))
      }
      const body = payload.contentType.toLowerCase().includes('text/event-stream')
        ? createSseReplayStream(payload.bodyText)
        : payload.bodyText
      return new Response(body, {
        status: payload.status,
        statusText: payload.statusText,
        headers,
      })
    } catch {
      // 损坏缓存项忽略并回退真实请求
      return null
    }
  }

  public wrapCachingStream(
    upstreamBody: ReadableStream<Uint8Array>,
    meta: LlmCacheWriteMeta,
  ): ReadableStream<Uint8Array> {
    const reader = upstreamBody.getReader()
    const chunks: Uint8Array[] = []
    const maxBytes = this.maxBodyBytes
    let totalBytes = 0
    let overflowed = false

    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read()
          if (done) {
            controller.close()
            if (!overflowed) {
              const capturedBody = Buffer.concat(chunks).toString('utf8')
              if (isCacheablePayload(meta.contentType, capturedBody)) {
                try {
                  const entryPayload: CachedProxyPayload = {
                    status: meta.status,
                    statusText: meta.statusText,
                    contentType: meta.contentType,
                    bodyText: capturedBody,
                    upstreamLatencyMs: meta.upstreamLatencyMs,
                  }
                  this.repository.setEntry({
                    cacheKey: meta.cacheKey,
                    provider: meta.protocol,
                    model: meta.model,
                    requestHash: meta.requestHash,
                    responseJson: JSON.stringify(entryPayload),
                    expiresAt: Date.now() + this.ttlMs,
                  })
                } catch {
                  // 缓存落盘异常不影响主响应链路
                }
              }
            }
            return
          }
          if (value !== undefined) {
            if (!overflowed) {
              totalBytes += value.byteLength
              if (totalBytes <= maxBytes) {
                chunks.push(value)
              } else {
                overflowed = true
                chunks.length = 0
              }
            }
            controller.enqueue(value)
          }
        } catch (error) {
          controller.error(error)
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => {})
      },
    })
  }
}

/**
 * 供应商同源反向代理控制器：统一注入服务端密钥并协调 SQLite 响应缓存。
 */
export class ProviderProxyController {
  private readonly options: ProviderProxyOptions
  private readonly cacheCoordinator: LlmCacheCoordinator | null

  constructor(options: ProviderProxyOptions) {
    this.options = options
    this.cacheCoordinator =
      options.llmCache !== undefined
        ? new LlmCacheCoordinator(options.llmCache, {
            ttlMs: options.cacheTtlMs,
          })
        : null
  }

  private isCacheEnabled(): boolean {
    const raw = this.options.cacheEnabled
    if (typeof raw === 'function') return raw() === true
    return raw === true
  }

  public async handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname
    const isOpenAI = path.startsWith('/api/openai/')
    const isAnthropic = path.startsWith('/api/anthropic/')
    if (!isOpenAI && !isAnthropic) return jsonError(404, 'unknown provider proxy path')

    const key = isOpenAI ? this.options.openaiKey : this.options.anthropicKey
    if (key === undefined || key === '') {
      return jsonError(401, `${isOpenAI ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'} 未配置`)
    }

    const protocol = isOpenAI ? 'openai-compatible' : 'anthropic'
    const target = isOpenAI
      ? proxyUrl(request.url, this.options.openaiBaseURL ?? OPENAI_BASE, '/api/openai')
      : proxyUrl(request.url, this.options.anthropicBaseURL ?? ANTHROPIC_BASE, '/api/anthropic')
    const headers = new Headers(request.headers)
    headers.delete('authorization')
    headers.delete('x-api-key')
    if (isOpenAI) headers.set('authorization', `Bearer ${key}`)
    else headers.set('x-api-key', key)

    const useCache =
      this.isCacheEnabled() &&
      this.cacheCoordinator !== null &&
      request.method.toUpperCase() === 'POST'

    let bodyText: string | undefined
    let requestHash: string | undefined
    let cacheKey: string | undefined
    if (useCache && this.cacheCoordinator !== null) {
      const lookupStartedAt = Date.now()
      bodyText = await request.text()
      const derived = this.cacheCoordinator.computeCacheKey(protocol, target, bodyText)
      requestHash = derived.requestHash
      cacheKey = derived.cacheKey
      const replayed = this.cacheCoordinator.tryReplay(cacheKey, lookupStartedAt)
      if (replayed !== null) {
        this.options.onCacheOutcome?.(true)
        return replayed
      }
    }

    const fetchImpl = this.options.fetchImpl ?? ((url, init) => fetch(url, init))
    const init = {
      method: request.method,
      headers,
      body:
        request.method === 'GET' || request.method === 'HEAD'
          ? undefined
          : useCache
            ? bodyText
            : request.body,
    } as RequestInit & { duplex?: 'half' }
    if (!useCache && init.body !== undefined) init.duplex = 'half'

    const fetchStartedAt = Date.now()
    const upstream = await fetchImpl(target, init)
    const upstreamLatencyMs = Math.max(1, Date.now() - fetchStartedAt)

    // Node fetch 会自动解压上游 body;必须去掉压缩/长度头,否则浏览器会按 zstd/gzip 再解压失败
    const responseHeaders = new Headers(upstream.headers)
    responseHeaders.delete('content-encoding')
    responseHeaders.delete('content-length')
    responseHeaders.delete('transfer-encoding')

    if (
      useCache &&
      requestHash !== undefined &&
      cacheKey !== undefined &&
      this.cacheCoordinator !== null
    ) {
      this.options.onCacheOutcome?.(false)
      responseHeaders.set('x-agentic-cache', 'MISS')
      responseHeaders.set('x-agentic-upstream-ms', String(upstreamLatencyMs))
      if (upstream.status === 200 && upstream.body !== null) {
        const model = extractModelName(bodyText ?? '')
        const contentType = responseHeaders.get('content-type') ?? 'application/json'
        const wrappedBody = this.cacheCoordinator.wrapCachingStream(upstream.body, {
          cacheKey,
          protocol,
          model,
          requestHash,
          status: upstream.status,
          statusText: upstream.statusText,
          contentType,
          upstreamLatencyMs,
        })
        return new Response(wrappedBody, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: responseHeaders,
        })
      }
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  }
}

export async function handleProviderProxy(
  request: Request,
  options: ProviderProxyOptions,
): Promise<Response> {
  const controller = new ProviderProxyController(options)
  return controller.handle(request)
}
