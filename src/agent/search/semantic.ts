/** 基于向量 API 与余弦相似度的语义元素检索器。 */

import type { CanvasElement } from '../../shared/element'
import { extractSearchableElementText } from './keyword'
import type { CanvasElementSearcher, ElementSearchMatch, EmbeddingProvider } from './types'

const DEFAULT_ENDPOINT = '/api/embeddings'
const DEFAULT_MODEL = 'text-embedding-3-small'
const DEFAULT_CACHE_LIMIT = 512
const DEFAULT_LIMIT = 8
const MAX_BATCH_SIZE = 128

/** 远程向量接口不可用(未配置密钥、503 或网络故障)时抛出,供上层回退到本地检索。 */
export class EmbeddingUnavailableError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'EmbeddingUnavailableError'
    this.status = status
  }
}

/** 计算两个同维向量的余弦相似度;零向量返回 0,维度不一致立即报错。 */
export function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) {
    throw new Error(`向量维度不一致: ${left.length} vs ${right.length}`)
  }
  if (left.length === 0) return 0

  let dot = 0
  let normLeft = 0
  let normRight = 0
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!
    const b = right[index]!
    dot += a * b
    normLeft += a * a
    normRight += b * b
  }
  const denom = Math.sqrt(normLeft) * Math.sqrt(normRight)
  if (denom === 0 || !Number.isFinite(denom)) return 0
  return dot / denom
}

function fnv1aHash(text: string): string {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export interface HttpEmbeddingProviderOptions {
  readonly endpoint?: string
  readonly model?: string
  readonly fetchImpl?: typeof fetch
}

/** 通过同源 `/api/embeddings` 代理获取文本向量。 */
export function createHttpEmbeddingProvider(
  options: HttpEmbeddingProviderOptions = {},
): EmbeddingProvider {
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT
  const model = options.model ?? DEFAULT_MODEL
  const fetchImpl = options.fetchImpl ?? fetch
  // 服务端明确返回 501/503（未配置向量密钥）时在实例内熔断，避免每轮检索重复产生 503 网络噪声
  let latchedUnavailable: { readonly status: number; readonly message: string } | null = null

  // 单次 404 可能是瞬态路由故障；同一实例连续复现才短暂退避。
  let misses = 0
  let retryAt = 0
  return {
    id: 'http-embeddings',
    model,
    async embed(texts, signal) {
      if (texts.length === 0) return []
      signal?.throwIfAborted()
      if (Date.now() < retryAt)
        throw new EmbeddingUnavailableError('向量服务暂时不可用，已使用本地检索', 404)
      if (latchedUnavailable !== null) {
        throw new EmbeddingUnavailableError(latchedUnavailable.message, latchedUnavailable.status)
      }
      let response: Response
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-embedding-fallback': 'keyword' },
          body: JSON.stringify({ model, input: [...texts] }),
          signal,
        })
      } catch (error) {
        signal?.throwIfAborted()
        misses = 0
        if (error instanceof DOMException && error.name === 'AbortError') {
          throw error
        }
        throw new EmbeddingUnavailableError('向量请求失败，已使用本地检索')
      }

      const payload = (await response.json().catch(() => null)) as {
        embeddings?: unknown
        fallback?: unknown
        upstreamStatus?: unknown
        reason?: unknown
        error?: unknown
      } | null
      signal?.throwIfAborted()
      const status =
        typeof payload?.upstreamStatus === 'number' ? payload.upstreamStatus : undefined
      // 老代理用 503 表示缺少密钥，网关返回的普通 503 仍需允许恢复。
      const missing =
        response.status === 503 &&
        typeof payload?.error === 'string' &&
        payload.error.includes('EMBEDDING_API_KEY')
      const reason = response.ok && payload?.fallback === 'keyword' ? payload.reason : undefined
      const bare404 = reason === 'temporary' && status === 404
      misses = bare404 ? misses + 1 : 0
      if (misses >= 2) retryAt = Date.now() + 60_000
      // 只记录白名单分类与数值状态，不输出输入、地址或上游正文。
      if (reason === 'temporary' || reason === 'unconfigured' || reason === 'unsupported') {
        console.info('[embeddings]', {
          reason,
          upstreamStatus: status,
          backoffMs: misses >= 2 ? 60_000 : 0,
        })
      }
      if (
        missing ||
        reason === 'unconfigured' ||
        reason === 'unsupported' ||
        response.status === 501
      ) {
        latchedUnavailable =
          missing || reason === 'unconfigured'
            ? { status: 503, message: '未配置 EMBEDDING_API_KEY，已使用本地检索' }
            : { status: status ?? 501, message: '服务商不支持向量接口，已使用本地检索' }
        throw new EmbeddingUnavailableError(latchedUnavailable.message, latchedUnavailable.status)
      }
      if (!response.ok)
        throw new EmbeddingUnavailableError(`向量服务 HTTP ${response.status}`, response.status)
      if (!payload || payload.fallback === 'keyword') {
        throw new EmbeddingUnavailableError('向量服务暂时不可用，已使用本地检索', status)
      }
      if (!Array.isArray(payload.embeddings) || payload.embeddings.length !== texts.length) {
        throw new EmbeddingUnavailableError('向量服务返回条目数量不匹配')
      }
      return payload.embeddings as readonly (readonly number[])[]
    },
  }
}

export interface SemanticSearcherOptions {
  readonly cacheLimit?: number
  readonly minSimilarity?: number
}

export function createSemanticElementSearcher(
  provider: EmbeddingProvider,
  options: SemanticSearcherOptions = {},
): CanvasElementSearcher {
  const cacheLimit = options.cacheLimit ?? DEFAULT_CACHE_LIMIT
  const minSimilarity = options.minSimilarity ?? 0
  const vectorCache = new Map<string, readonly number[]>()

  const cacheKey = (text: string): string =>
    `${provider.id}:${provider.model}:${fnv1aHash(text)}:${text}`

  const getCached = (text: string): readonly number[] | undefined => {
    const key = cacheKey(text)
    const existing = vectorCache.get(key)
    if (existing === undefined) return undefined
    // 访问命中后刷新 LRU 顺序
    vectorCache.delete(key)
    vectorCache.set(key, existing)
    return existing
  }

  const setCached = (text: string, vector: readonly number[]): void => {
    const key = cacheKey(text)
    if (vectorCache.has(key)) vectorCache.delete(key)
    vectorCache.set(key, vector)
    if (vectorCache.size > cacheLimit) {
      const oldest = vectorCache.keys().next().value
      if (oldest !== undefined) vectorCache.delete(oldest)
    }
  }

  const ensureVectors = async (
    texts: readonly string[],
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<string, readonly number[]>> => {
    const resolved = new Map<string, readonly number[]>()
    const missing: string[] = []
    for (const text of texts) {
      const cached = getCached(text)
      if (cached !== undefined) {
        resolved.set(text, cached)
      } else if (!resolved.has(text) && !missing.includes(text)) {
        missing.push(text)
      }
    }

    for (let start = 0; start < missing.length; start += MAX_BATCH_SIZE) {
      const chunk = missing.slice(start, start + MAX_BATCH_SIZE)
      const vectors = await provider.embed(chunk, signal)
      if (vectors.length !== chunk.length) {
        throw new EmbeddingUnavailableError('向量数量与输入条数不一致')
      }
      for (let index = 0; index < chunk.length; index += 1) {
        const text = chunk[index]!
        const vector = vectors[index]!
        setCached(text, vector)
        resolved.set(text, vector)
      }
    }

    return resolved
  }

  return {
    mode: 'semantic',
    async search(elements: readonly CanvasElement[], request, signal) {
      const limit = request.limit ?? DEFAULT_LIMIT
      if (elements.length === 0) {
        return {
          query: request.query,
          mode: 'semantic',
          effectiveProvider: 'embedding',
          total: 0,
          matches: [],
        }
      }

      const extracted = elements.map((element) => ({
        element,
        meta: extractSearchableElementText(element),
      }))
      const allTexts = [request.query, ...extracted.map((item) => item.meta.searchDocument)]
      const vectors = await ensureVectors(allTexts, signal)
      const queryVector = vectors.get(request.query)
      if (queryVector === undefined) {
        throw new EmbeddingUnavailableError('未能获取查询向量')
      }

      const matches: ElementSearchMatch[] = []
      for (const { element, meta } of extracted) {
        const elementVector = vectors.get(meta.searchDocument)
        if (elementVector === undefined) continue
        const similarity = cosineSimilarity(queryVector, elementVector)
        if (similarity <= minSimilarity) continue
        matches.push({
          id: element.id,
          type: element.type,
          ...(meta.kind === undefined ? {} : { kind: meta.kind }),
          text: meta.text.slice(0, 120),
          snippet: meta.snippet,
          score: Number(similarity.toFixed(4)),
        })
      }

      matches.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      return {
        query: request.query,
        mode: 'semantic',
        effectiveProvider: 'embedding',
        total: matches.length,
        matches: matches.slice(0, limit),
      }
    },
  }
}
