/**
 * 服务端向量生成代理:转发 OpenAI-compatible `/embeddings` 请求。
 *
 * 浏览器只请求同源 `/api/embeddings`,密钥与上游地址仅保留在服务端环境变量;
 * 未配置可用密钥时返回 503,客户端据此降级到本地检索。
 */

import { setTimeout as delay } from 'node:timers/promises'

export interface EmbeddingsProxyOptions {
  readonly apiKey?: string
  readonly baseURL?: string
  readonly model?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const DEFAULT_MODEL = 'text-embedding-3-small'
const DEFAULT_TIMEOUT_MS = 20_000
const RETRY_DELAY_MS = 150
const MAX_INPUTS = 128
const MAX_CHARS_PER_INPUT = 4000

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

interface ParsedEmbeddingRequest {
  readonly inputs: readonly string[]
  readonly model?: string
}

function parseBody(raw: unknown): ParsedEmbeddingRequest | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return '请求体必须是 JSON 对象'
  }
  const record = raw as { input?: unknown; model?: unknown }
  let inputs: string[]
  if (typeof record.input === 'string') {
    const trimmed = record.input.trim()
    if (trimmed === '') return 'input 不能为空字符串'
    if (trimmed.length > MAX_CHARS_PER_INPUT) {
      return `单条 input 不能超过 ${MAX_CHARS_PER_INPUT} 字符`
    }
    inputs = [trimmed]
  } else if (Array.isArray(record.input)) {
    if (record.input.length === 0 || record.input.length > MAX_INPUTS) {
      return `input 数组长度必须在 1-${MAX_INPUTS} 之间`
    }
    inputs = []
    for (let index = 0; index < record.input.length; index += 1) {
      const item = record.input[index]
      if (typeof item !== 'string' || item.trim() === '') {
        return `input[${index}] 必须是非空字符串`
      }
      const trimmed = item.trim()
      if (trimmed.length > MAX_CHARS_PER_INPUT) {
        return `input[${index}] 不能超过 ${MAX_CHARS_PER_INPUT} 字符`
      }
      inputs.push(trimmed)
    }
  } else {
    return 'input 必须是字符串或字符串数组'
  }

  if (record.model !== undefined) {
    if (typeof record.model !== 'string' || record.model.trim() === '') {
      return 'model 必须是非空字符串'
    }
    return { inputs, model: record.model.trim() }
  }
  return { inputs }
}

function parseUpstreamEmbeddings(
  payload: unknown,
  expectedCount: number,
  fallbackModel: string,
): { readonly model: string; readonly embeddings: readonly (readonly number[])[] } {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('向量上游返回了非对象响应')
  }
  const record = payload as { model?: unknown; data?: unknown }
  if (!Array.isArray(record.data) || record.data.length !== expectedCount) {
    throw new Error(
      `向量上游返回条目数不匹配: 期望 ${expectedCount}, 实际 ${Array.isArray(record.data) ? record.data.length : 0}`,
    )
  }

  const ordered = record.data
    .map((entry, position) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new Error(`向量上游第 ${position} 项格式无效`)
      }
      const item = entry as { index?: unknown; embedding?: unknown }
      if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
        throw new Error(`向量上游第 ${position} 项缺少非空 embedding 数组`)
      }
      const vector = item.embedding.map((num) => (typeof num === 'number' ? num : NaN))
      if (vector.some((num) => !Number.isFinite(num))) {
        throw new Error(`向量上游第 ${position} 项包含非法浮点数`)
      }
      const index =
        typeof item.index === 'number' && Number.isInteger(item.index) ? item.index : position
      return { index, vector }
    })
    .sort((left, right) => left.index - right.index)

  const resolvedModel =
    typeof record.model === 'string' && record.model.trim() !== ''
      ? record.model.trim()
      : fallbackModel

  return {
    model: resolvedModel,
    embeddings: ordered.map((item) => item.vector),
  }
}

/** 处理同源 `/api/embeddings` POST 请求。 */
export async function handleEmbeddings(
  request: Request,
  options: EmbeddingsProxyOptions = {},
): Promise<Response> {
  if (request.method !== 'POST') {
    return json(405, { error: '仅支持 POST 请求' })
  }

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return json(400, { error: '请求体必须是有效 JSON' })
  }

  const parsed = parseBody(rawBody)
  if (typeof parsed === 'string') {
    return json(400, { error: parsed })
  }

  // 浏览器显式支持分类回退，旧调用方仍按原 HTTP 状态处理。
  const classified = request.headers.get('x-embedding-fallback') === 'keyword'
  const fallback = (
    reason: 'unconfigured' | 'unsupported' | 'temporary',
    upstreamStatus?: number,
  ) => json(200, { fallback: 'keyword', reason, upstreamStatus })
  const apiKey = options.apiKey?.trim() ?? ''
  if (apiKey === '') {
    if (classified) return fallback('unconfigured')
    return json(503, { error: '未配置 EMBEDDING_API_KEY 或 OPENAI_API_KEY,无法调用远程向量接口' })
  }

  const baseURL = (options.baseURL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '')
  const model = parsed.model ?? (options.model?.trim() || DEFAULT_MODEL)
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  let retrying = false
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)])
    const fetchEmbeddings = () =>
      fetchImpl(`${baseURL}/embeddings`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          input: [...parsed.inputs],
        }),
        signal,
      })

    request.signal.throwIfAborted()
    let upstream = await fetchEmbeddings()
    while (upstream.status === 502 || upstream.status === 503) {
      await upstream.body?.cancel().catch(() => {})
      if (retrying)
        return classified
          ? fallback('temporary', upstream.status)
          : json(200, { fallback: 'keyword' })
      // 重试与初次请求共享超时预算。临时故障只降级本次检索，避免客户端永久熔断。
      retrying = true
      await delay(RETRY_DELAY_MS, undefined, { signal })
      upstream = await fetchEmbeddings()
    }

    if (!upstream.ok) {
      if (classified) {
        let unsupported = upstream.status === 405 || upstream.status === 501
        if (upstream.status === 404) {
          const body = (await upstream.json().catch(() => null)) as {
            error?: { code?: unknown }
          } | null
          request.signal.throwIfAborted()
          unsupported =
            body?.error?.code === 'unsupported' || body?.error?.code === 'unsupported_endpoint'
        } else {
          await upstream.body?.cancel().catch(() => {})
        }
        return fallback(unsupported ? 'unsupported' : 'temporary', upstream.status)
      }
      await upstream.body?.cancel().catch(() => {})
      return json(502, { error: `向量上游请求失败 HTTP ${upstream.status}` })
    }

    const normalized = parseUpstreamEmbeddings(await upstream.json(), parsed.inputs.length, model)
    return json(200, normalized)
  } catch (error) {
    request.signal.throwIfAborted()
    if (classified) return fallback('temporary')
    // fetch 在连接被重置时抛出 TypeError。只对已收到网关错误的重试降级。
    if (
      retrying &&
      error instanceof Error &&
      (error instanceof TypeError || error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
      return json(200, { fallback: 'keyword' })
    }
    return json(502, {
      error: '向量服务暂时不可用',
    })
  }
}
