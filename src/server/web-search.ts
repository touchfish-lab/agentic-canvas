/**
 * 服务端联网搜索代理：支持 Tavily、Brave Search、Exa、DeepSeek 与 Anthropic 原生搜索。
 * 浏览器只发 query，密钥仅保存在服务端配置或环境变量中。
 */

import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'

export type WebSearchEngine = 'tavily' | 'brave' | 'exa' | 'deepseek' | 'anthropic'

export interface WebSearchOptions {
  readonly engine?: WebSearchEngine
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
  readonly sourceTitle?: string
  readonly sourceType?: 'official' | 'news' | 'unknown'
  readonly width?: number
  readonly height?: number
}

export interface WebSearchResult {
  readonly answer: string
  readonly sources: readonly WebSource[]
  readonly images: readonly WebImage[]
  readonly truncated: boolean
}

export interface WebSearchGroup {
  readonly query: string
  readonly answer: string
  readonly sources: readonly WebSource[]
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com/anthropic/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1'
const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-20250514'
const DEFAULT_TAVILY_BASE_URL = 'https://api.tavily.com'
const DEFAULT_BRAVE_BASE_URL = 'https://api.search.brave.com/res/v1'
const DEFAULT_EXA_BASE_URL = 'https://api.exa.ai'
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

function summarizeSourcesAsAnswer(sources: readonly WebSource[]): string {
  return sources
    .slice(0, 5)
    .map((source) => {
      const heading = sourceLabel(source.url, source.title)
      return source.snippet !== undefined && source.snippet !== ''
        ? `- ${heading}：${source.snippet}`
        : `- ${heading}`
    })
    .join('\n')
}

async function runTavilySearch(
  query: string,
  options: {
    readonly apiKey: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const response = await options.fetchImpl(`${options.baseURL}/search`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      api_key: options.apiKey,
      query,
      search_depth: 'basic',
      max_results: MAX_RESULTS,
      include_answer: true,
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Tavily 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 500)}`}`,
    )
  }
  const value = (await response.json()) as unknown
  if (typeof value !== 'object' || value === null) {
    throw new Error('Tavily 搜索上游返回了非对象响应')
  }
  const record = value as Record<string, unknown>
  const rawResults = Array.isArray(record.results) ? record.results : []
  const sources: WebSource[] = []
  const seen = new Set<string>()
  for (const item of rawResults) {
    if (typeof item !== 'object' || item === null) continue
    const entry = item as Record<string, unknown>
    if (typeof entry.url !== 'string' || entry.url.trim() === '') continue
    const url = entry.url.trim()
    if (seen.has(url)) continue
    seen.add(url)
    sources.push({
      url,
      ...(typeof entry.title === 'string' && entry.title.trim() !== ''
        ? { title: entry.title.trim() }
        : {}),
      ...(typeof entry.content === 'string' && entry.content.trim() !== ''
        ? { snippet: entry.content.trim().slice(0, 400) }
        : {}),
      ...(typeof entry.published_date === 'string' && entry.published_date.trim() !== ''
        ? { publishedAt: entry.published_date.trim() }
        : {}),
    })
  }
  if (sources.length === 0) {
    throw new Error(`Tavily 搜索没有返回结果（query: ${query}）`)
  }
  const rawAnswer =
    typeof record.answer === 'string' && record.answer.trim() !== ''
      ? record.answer.trim()
      : summarizeSourcesAsAnswer(sources)
  return {
    answer: rawAnswer,
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
  }
}

async function runBraveSearch(
  query: string,
  options: {
    readonly apiKey: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/web/search?q=${encodeURIComponent(query)}&count=${MAX_RESULTS}`
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'error',
    headers: {
      accept: 'application/json',
      'x-subscription-token': options.apiKey,
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Brave 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 500)}`}`,
    )
  }
  const value = (await response.json()) as unknown
  if (typeof value !== 'object' || value === null) {
    throw new Error('Brave 搜索上游返回了非对象响应')
  }
  const webObj = (value as { web?: unknown }).web
  const rawResults =
    typeof webObj === 'object' &&
    webObj !== null &&
    Array.isArray((webObj as { results?: unknown }).results)
      ? (webObj as { results: unknown[] }).results
      : []
  const sources: WebSource[] = []
  const seen = new Set<string>()
  for (const item of rawResults) {
    if (typeof item !== 'object' || item === null) continue
    const entry = item as Record<string, unknown>
    if (typeof entry.url !== 'string' || entry.url.trim() === '') continue
    const url = entry.url.trim()
    if (seen.has(url)) continue
    seen.add(url)
    sources.push({
      url,
      ...(typeof entry.title === 'string' && entry.title.trim() !== ''
        ? { title: entry.title.trim() }
        : {}),
      ...(typeof entry.description === 'string' && entry.description.trim() !== ''
        ? { snippet: entry.description.trim().slice(0, 400) }
        : {}),
      ...(typeof entry.age === 'string' && entry.age.trim() !== ''
        ? { publishedAt: entry.age.trim() }
        : {}),
    })
  }
  if (sources.length === 0) {
    throw new Error(`Brave 搜索没有返回结果（query: ${query}）`)
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
  }
}

async function runExaSearch(
  query: string,
  options: {
    readonly apiKey: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const response = await options.fetchImpl(`${options.baseURL}/search`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-api-key': options.apiKey,
    },
    body: JSON.stringify({
      query,
      numResults: MAX_RESULTS,
      contents: { text: { maxCharacters: 400 } },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Exa 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 500)}`}`,
    )
  }
  const value = (await response.json()) as unknown
  if (typeof value !== 'object' || value === null) {
    throw new Error('Exa 搜索上游返回了非对象响应')
  }
  const rawResults = Array.isArray((value as { results?: unknown }).results)
    ? (value as { results: unknown[] }).results
    : []
  const sources: WebSource[] = []
  const seen = new Set<string>()
  for (const item of rawResults) {
    if (typeof item !== 'object' || item === null) continue
    const entry = item as Record<string, unknown>
    if (typeof entry.url !== 'string' || entry.url.trim() === '') continue
    const url = entry.url.trim()
    if (seen.has(url)) continue
    seen.add(url)
    sources.push({
      url,
      ...(typeof entry.title === 'string' && entry.title.trim() !== ''
        ? { title: entry.title.trim() }
        : {}),
      ...(typeof entry.text === 'string' && entry.text.trim() !== ''
        ? { snippet: entry.text.trim().slice(0, 400) }
        : {}),
      ...(typeof entry.publishedDate === 'string' && entry.publishedDate.trim() !== ''
        ? { publishedAt: entry.publishedDate.trim() }
        : {}),
    })
  }
  if (sources.length === 0) {
    throw new Error(`Exa 搜索没有返回结果（query: ${query}）`)
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
  }
}

export async function executeWebSearchQuery(
  query: string,
  options: WebSearchOptions,
): Promise<WebSearchResult> {
  const apiKey = options.apiKey?.trim() ?? ''
  if (apiKey === '') {
    throw new Error('尚未配置联网搜索 API Key')
  }
  const engine: WebSearchEngine = options.engine ?? 'deepseek'
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const customBase = options.baseURL?.trim().replace(/\/+$/, '')

  if (engine === 'tavily') {
    return runTavilySearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_TAVILY_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'brave') {
    return runBraveSearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BRAVE_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'exa') {
    return runExaSearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_EXA_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'anthropic') {
    return runSearch(query, {
      apiKey,
      baseURL:
        customBase !== undefined && customBase !== '' ? customBase : DEFAULT_ANTHROPIC_BASE_URL,
      model:
        options.model !== undefined && options.model.trim() !== ''
          ? options.model.trim()
          : DEFAULT_ANTHROPIC_MODEL,
      fetchImpl,
      timeoutMs,
    })
  }
  return runSearch(query, {
    apiKey,
    baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BASE_URL,
    model:
      options.model !== undefined && options.model.trim() !== ''
        ? options.model.trim()
        : DEFAULT_MODEL,
    fetchImpl,
    timeoutMs,
  })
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

export async function assertSafeRemoteUrl(value: string): Promise<boolean> {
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

function extractImageUrls(html: string, baseUrl: string): string[] {
  const candidates: string[] = []

  // 1) JSON 内嵌的高清主图(部分电商/媒体站点)
  const maxPattern = /\?['"]imageMaxUrl\?['"]\s*:\s*\?['"]([^'"\\]+)/gi
  for (const match of html.matchAll(maxPattern)) {
    if (match[1] !== undefined)
      candidates.push(match[1].replace(/\\\//g, '/').replace(/&amp;/g, '&'))
  }

  // 2) 社交卡片图
  const metaPatterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["']/gi,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/gi,
  ]
  for (const pattern of metaPatterns) {
    for (const match of html.matchAll(pattern)) {
      if (match[1] !== undefined) candidates.push(match[1].replace(/&amp;/g, '&'))
    }
  }

  // 3) 正文图片。新闻页通常只有 og:image 缺失,正文 <img> 才是真照片。
  for (const imgMatch of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = imgMatch[0]
    const attrs = /(?:src|data-src|data-original|data-lazy-src|data-actualsrc)=["']([^"']+)["']/gi
    for (const attr of tag.matchAll(attrs)) {
      if (attr[1] !== undefined) candidates.push(attr[1].replace(/&amp;/g, '&'))
    }
  }

  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of candidates) {
    let resolved: string
    try {
      resolved = new URL(raw, baseUrl).toString()
    } catch {
      continue
    }
    if (!isSafeHttpUrl(resolved) || seen.has(resolved)) continue
    // 过滤站点头图/头像/图标/二维码等非正文图
    if (/logo|avatar|icon|sprite|emoji|qrcode|static\/|header_bg|favicon/i.test(resolved)) continue
    seen.add(resolved)
    result.push(resolved)
  }
  return result.slice(0, 6)
}

function imageDimensions(url: string): { width?: number; height?: number } {
  const match = /[_-]w[_-](\d{2,5})[_-]h[_-](\d{2,5})/i.exec(url)
  if (match?.[1] === undefined || match[2] === undefined) return {}
  return { width: Number(match[1]), height: Number(match[2]) }
}

function sourceTypeFor(url: string, title: string | undefined): 'official' | 'news' | 'unknown' {
  const haystack = `${url} ${title ?? ''}`
  if (/lolesports|lpl\.qq|riotgames|官方|赛事官方|战队官博/i.test(haystack)) return 'official'
  if (/sina|hupu|qq\.com|163\.com|sohu|ifeng|weibo/i.test(haystack)) return 'news'
  return 'unknown'
}

function imagePriority(url: string): number {
  let score = 0
  if (/news-editor|article|upload|photo|content|media/i.test(url)) score += 40
  if (/w_\d{3,4}_h_\d{3,4}/i.test(url)) score += 20
  if (/\.(jpe?g|webp)(\?|$)/i.test(url)) score += 10
  if (/crop\./i.test(url)) score -= 30
  return score
}

async function extractImages(
  sources: readonly WebSource[],
  fetchImpl: typeof fetch,
): Promise<readonly WebImage[]> {
  const candidates: { image: WebImage; score: number }[] = []
  const seen = new Set<string>()
  await Promise.all(
    sources.slice(0, 6).map(async (source) => {
      try {
        const html = await fetchSafeHtml(source.url, fetchImpl)
        if (html === undefined) return
        for (const imageUrl of extractImageUrls(html, source.url)) {
          if (seen.has(imageUrl)) continue
          seen.add(imageUrl)
          const title = source.title ?? ''
          const sourceBonus =
            (/赛后|返图|合照|庆祝|现场|夺冠|战胜|决赛/i.test(title) ? 24 : 0) -
            (/演员|观赛照|观众|花絮|广告/i.test(title) ? 18 : 0)
          candidates.push({
            image: {
              url: imageUrl,
              sourceUrl: source.url,
              ...(source.title === undefined ? {} : { alt: source.title }),
              ...(source.title === undefined ? {} : { sourceTitle: source.title }),
              sourceType: sourceTypeFor(source.url, source.title),
              ...imageDimensions(imageUrl),
            },
            score: imagePriority(imageUrl) + sourceBonus,
          })
        }
      } catch {
        // 图片只是增强信息;抓取失败不影响搜索结果
      }
    }),
  )
  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((candidate) => candidate.image)
}

export async function handleWebSearch(
  request: Request,
  options: WebSearchOptions,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: '只支持 POST' })
  const apiKey = options.apiKey
  if (apiKey === undefined || apiKey === '') {
    return json(401, {
      error: '尚未配置联网搜索，请打开「设置 → 搜索」选择搜索引擎并填写 API Key',
    })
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
    const fetchImpl = options.fetchImpl ?? fetch
    // 多 query 并发;每个 query 独立搜索,按 query 顺序合并去重来源
    const results = await Promise.all(
      parsed.map((query) => executeWebSearchQuery(query, { ...options, apiKey, fetchImpl })),
    )
    const seen = new Set<string>()
    const sources: WebSource[] = []
    for (const result of results) {
      for (const source of result.sources) {
        if (seen.has(source.url)) continue
        seen.add(source.url)
        sources.push(source)
      }
    }
    const images = await extractImages(sources.slice(0, MAX_RESULTS), fetchImpl)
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
      groups: results.map((result, index) => ({
        query: parsed[index]!,
        answer: result.answer,
        sources: result.sources,
      })),
    })
  } catch (error) {
    return json(502, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export { sourceLabel }
