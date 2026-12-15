/**
 * 真实 provider 的服务端代理:浏览器只请求同源 /api/*,API key 只在 server env。
 * 直接转发 provider 原生请求/SSE 响应,不解析业务内容。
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
  /** 是否开启响应缓存（默认关闭，开启时支持非流式与 SSE 流式响应缓存回放） */
  readonly cacheEnabled?: boolean
  /** 缓存 TTL（毫秒，默认 24 小时） */
  readonly cacheTtlMs?: number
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

function computeRequestHash(protocol: string, target: string, bodyText: string): string {
  return createHash('sha256').update(`${protocol}\n${target}\n${bodyText}`).digest('hex')
}

function createCachingStream(
  upstreamBody: ReadableStream<Uint8Array>,
  onComplete: (bodyText: string) => void,
): ReadableStream<Uint8Array> {
  const reader = upstreamBody.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  let overflowed = false

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          if (!overflowed) {
            const merged = Buffer.concat(chunks)
            onComplete(merged.toString('utf8'))
          }
          return
        }
        if (value !== undefined) {
          if (!overflowed) {
            totalBytes += value.byteLength
            if (totalBytes <= MAX_CACHED_BODY_BYTES) {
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

export async function handleProviderProxy(
  request: Request,
  options: ProviderProxyOptions,
): Promise<Response> {
  const path = new URL(request.url).pathname
  const isOpenAI = path.startsWith('/api/openai/')
  const isAnthropic = path.startsWith('/api/anthropic/')
  if (!isOpenAI && !isAnthropic) return jsonError(404, 'unknown provider proxy path')

  const key = isOpenAI ? options.openaiKey : options.anthropicKey
  if (key === undefined || key === '') {
    return jsonError(401, `${isOpenAI ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'} 未配置`)
  }

  const protocol = isOpenAI ? 'openai-compatible' : 'anthropic'
  const target = isOpenAI
    ? proxyUrl(request.url, options.openaiBaseURL ?? OPENAI_BASE, '/api/openai')
    : proxyUrl(request.url, options.anthropicBaseURL ?? ANTHROPIC_BASE, '/api/anthropic')
  const headers = new Headers(request.headers)
  headers.delete('authorization')
  headers.delete('x-api-key')
  // 剔除本地转发头并显式禁用上游压缩：Node fetch（undici）无法自动解压 zstd，
  // 透传浏览器的 accept-encoding: ..., zstd 会导致上游下发原始 zstd 流并被当作 SSE 文本截断
  headers.delete('host')
  headers.delete('connection')
  headers.delete('content-length')
  headers.set('accept-encoding', 'identity')
  if (isOpenAI) headers.set('authorization', `Bearer ${key}`)
  else headers.set('x-api-key', key)

  const useCache =
    options.cacheEnabled === true &&
    options.llmCache !== undefined &&
    request.method.toUpperCase() === 'POST'

  let bodyText: string | undefined
  let requestHash: string | undefined
  let cacheKey: string | undefined
  if (useCache) {
    bodyText = await request.text()
    requestHash = computeRequestHash(protocol, target, bodyText)
    cacheKey = `${protocol}:${requestHash}`
    const cached = options.llmCache?.getValidEntry(cacheKey)
    if (cached !== null && cached !== undefined) {
      try {
        const payload = JSON.parse(cached.responseJson) as CachedProxyPayload
        return new Response(payload.bodyText, {
          status: payload.status,
          statusText: payload.statusText,
          headers: {
            'content-type': payload.contentType,
            'x-agentic-cache': 'HIT',
          },
        })
      } catch {
        // 损坏缓存项忽略并回退真实请求
      }
    }
  }

  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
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
  const upstream = await fetchImpl(target, init)

  // Node fetch 会自动解压上游 body;必须去掉压缩/长度头,否则浏览器会按 zstd/gzip 再解压失败
  const responseHeaders = new Headers(upstream.headers)
  responseHeaders.delete('content-encoding')
  responseHeaders.delete('content-length')
  responseHeaders.delete('transfer-encoding')

  if (useCache && requestHash !== undefined && cacheKey !== undefined && options.llmCache) {
    responseHeaders.set('x-agentic-cache', 'MISS')
    if (upstream.status === 200 && upstream.body !== null) {
      const llmCache = options.llmCache
      const model = extractModelName(bodyText ?? '')
      const contentType = responseHeaders.get('content-type') ?? 'application/json'
      const ttl = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
      const wrappedBody = createCachingStream(upstream.body, (capturedBody) => {
        try {
          const entryPayload: CachedProxyPayload = {
            status: upstream.status,
            statusText: upstream.statusText,
            contentType,
            bodyText: capturedBody,
          }
          llmCache.setEntry({
            cacheKey,
            provider: protocol,
            model,
            requestHash,
            responseJson: JSON.stringify(entryPayload),
            expiresAt: Date.now() + ttl,
          })
        } catch {
          // 缓存落盘异常不影响主响应链路
        }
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
