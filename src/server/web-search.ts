/**
 * 服务端联网搜索代理:使用 DeepSeek Anthropic-compatible Messages +
 * 原生 web_search_20250305 工具。浏览器只发 query,key 只留在 server env。
 */

import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'

export interface WebSearchOptions {
  readonly apiKey?: string
  readonly baseURL?: string
  readonly model?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

export interface WebSource {
  readonly url: string
  readonly title?: string
  readonly snippet?: string
  readonly publishedAt?: string
}

export interface WebImage {
  readonly url: string
  readonly sourceUrl: string
  readonly alt?: string
}

export interface WebSearchResult {
  readonly answer: string
  readonly sources: readonly WebSource[]
  readonly images: readonly WebImage[]
  readonly truncated: boolean
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com/anthropic/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const MAX_QUERIES = 4
const MAX_RESULTS = 8

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function parseQueries(input: unknown): string[] | string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return 'body 必须是对象'
  }
  const raw = (input as { queries?: unknown }).queries
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_QUERIES) {
    return `queries 必须是 1-${MAX_QUERIES} 项数组`
  }
  const queries = raw.map((query) => (typeof query === 'string' ? query.trim() : ''))
  if (queries.some((query) => query === '')) return 'query 必须是非空字符串'
  if (queries.some((query) => query.length > 200)) return '单个 query 不能超过 200 字符'
  return [...new Set(queries)]
}

function sourceLabel(url: string, title: string | undefined): string {
  if (title !== undefined && title !== '') return title
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function mapSearchResponse(value: unknown, query: string): WebSearchResult {
  if (typeof value !== 'object' || value === null) {
    throw new Error('搜索上游返回了非对象响应')
  }
  const content = (value as { content?: unknown }).content
  if (!Array.isArray(content)) throw new Error('搜索上游缺少 content')
  const answers: string[] = []
  const sources: WebSource[] = []
  const seen = new Set<string>()
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const record = block as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string' && record.text.trim() !== '') {
      answers.push(record.text.trim())
    }
    if (record.type !== 'web_search_tool_result' || !Array.isArray(record.content)) continue
    for (const item of record.content) {
      if (typeof item !== 'object' || item === null) continue
      const result = item as Record<string, unknown>
      if (result.type !== 'web_search_result' || typeof result.url !== 'string') continue
      if (seen.has(result.url)) continue
      seen.add(result.url)
      sources.push({
        url: result.url,
        ...(typeof result.title === 'string' && result.title !== '' ? { title: result.title } : {}),
        ...(typeof result.page_age === 'string' && result.page_age !== ''
          ? { publishedAt: result.page_age }
          : {}),
      })
    }
  }
  if (sources.length === 0) {
    throw new Error(`DeepSeek 搜索没有返回 web_search_result（query: ${query}）`)
  }
  return {
    answer: answers.join('\n\n'),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
  }
}

async function runSearch(
  query: string,
  options: Required<
    Pick<WebSearchOptions, 'apiKey' | 'baseURL' | 'model' | 'fetchImpl' | 'timeoutMs'>
  >,
): Promise<WebSearchResult> {
  const response = await options.fetchImpl(`${options.baseURL}/messages`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-api-key': options.apiKey,
      authorization: `Bearer ${options.apiKey}`,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: options.model,
      max_tokens: 4096,
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: `Perform a web search for the query: ${query}` }],
        },
      ],
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
      thinking: { type: 'disabled' },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 500)}`}`,
    )
  }
  return mapSearchResponse(await response.json(), query)
}

function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const parts = address.split('.').map((part) => Number(part))
    const [a, b] = parts
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    )
  }
  if (isIP(address) === 6) {
    const normalized = address.toLowerCase()
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('::ffff:127.') ||
      normalized.startsWith('::ffff:10.') ||
      normalized.startsWith('::ffff:192.168.')
    )
  }
  return true
}

/** 同步字面量校验;域名解析校验见 assertSafeRemoteUrl。 */
export function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username !== '' || url.password !== '') return false
    let host = url.hostname.toLowerCase()
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === 'localtest.me' ||
      host.endsWith('.localtest.me') ||
      host.endsWith('.nip.io')
    ) {
      return false
    }
    if (isIP(host) !== 0) return !isPrivateAddress(host)
    return true
  } catch {
    return false
  }
}

async function assertSafeRemoteUrl(value: string): Promise<boolean> {
  if (!isSafeHttpUrl(value)) return false
  const host = new URL(value).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) !== 0) return true
  try {
    const addresses = await lookup(host, { all: true })
    return addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address))
  } catch {
    return false
  }
}

const MAX_HTML_BYTES = 512 * 1024

async function readLimitedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) throw new Error('页面超过大小限制')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

async function fetchSafeHtml(
  sourceUrl: string,
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  let current = sourceUrl
  for (let hop = 0; hop < 3; hop += 1) {
    if (!(await assertSafeRemoteUrl(current))) return undefined
    const response = await fetchImpl(current, {
      headers: { 'user-agent': 'AgenticCanvas/0.1 (product image extraction)' },
      signal: AbortSignal.timeout(8_000),
      redirect: 'manual',
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null) return undefined
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) return undefined
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html')) return undefined
    const length = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(length) && length > MAX_HTML_BYTES) return undefined
    return readLimitedText(response, MAX_HTML_BYTES)
  }
  return undefined
}

function extractImageUrl(html: string, baseUrl: string): string | undefined {
  // Cyberbiz 等商品页把产品主图放在 imageMaxUrl(通常 2048x2048),og:image 只是缩略图
  const maxMatch = /\\?['"]imageMaxUrl\\?['"]\s*:\s*\\?['"]([^'"\\]+)/i.exec(html)
  if (maxMatch?.[1] !== undefined) {
    try {
      const resolved = new URL(
        maxMatch[1].replace(/\\\//g, '/').replace(/&amp;/g, '&'),
        baseUrl,
      ).toString()
      if (isSafeHttpUrl(resolved)) return resolved
    } catch {
      // fall through to og:image
    }
  }
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(html)
    if (match?.[1] === undefined) continue
    try {
      const resolved = new URL(match[1].replace(/&amp;/g, '&'), baseUrl).toString()
      if (isSafeHttpUrl(resolved)) return resolved
    } catch {
      // ignore malformed image URL
    }
  }
  return undefined
}

async function extractImages(
  sources: readonly WebSource[],
  fetchImpl: typeof fetch,
): Promise<readonly WebImage[]> {
  const images: WebImage[] = []
  const seen = new Set<string>()
  await Promise.all(
    sources.slice(0, 3).map(async (source) => {
      try {
        const html = await fetchSafeHtml(source.url, fetchImpl)
        if (html === undefined) return
        const imageUrl = extractImageUrl(html, source.url)
        if (imageUrl === undefined || seen.has(imageUrl)) return
        seen.add(imageUrl)
        images.push({
          url: imageUrl,
          sourceUrl: source.url,
          ...(source.title === undefined ? {} : { alt: source.title }),
        })
      } catch {
        // 图片只是增强信息;抓取失败不影响搜索结果
      }
    }),
  )
  return images.slice(0, 3)
}

export async function handleWebSearch(
  request: Request,
  options: WebSearchOptions,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: '只支持 POST' })
  const apiKey = options.apiKey
  if (apiKey === undefined || apiKey === '') {
    return json(401, { error: 'OPENAI_API_KEY 未配置，无法使用联网搜索' })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(400, { error: '请求体不是合法 JSON' })
  }
  const parsed = parseQueries(body)
  if (typeof parsed === 'string') return json(400, { error: parsed })

  try {
    const resolved = {
      apiKey,
      baseURL: (options.baseURL ?? DEFAULT_BASE_URL).replace(/\/$/, ''),
      model: options.model ?? DEFAULT_MODEL,
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.timeoutMs ?? 60_000,
    }
    // 多 query 并发;每个 query 独立搜索,按 query 顺序合并去重来源
    const results = await Promise.all(parsed.map((query) => runSearch(query, resolved)))
    const seen = new Set<string>()
    const sources: WebSource[] = []
    for (const result of results) {
      for (const source of result.sources) {
        if (seen.has(source.url)) continue
        seen.add(source.url)
        sources.push(source)
      }
    }
    const images = await extractImages(sources.slice(0, MAX_RESULTS), resolved.fetchImpl)
    return json(200, {
      answer: results
        .map((result, index) =>
          result.answer === '' ? '' : `### ${parsed[index]}\n${result.answer}`,
        )
        .filter(Boolean)
        .join('\n\n'),
      sources: sources.slice(0, MAX_RESULTS),
      images,
      truncated: sources.length > MAX_RESULTS || results.some((result) => result.truncated),
    })
  } catch (error) {
    return json(502, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export { sourceLabel }
