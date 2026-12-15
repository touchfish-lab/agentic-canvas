/**
 * 服务端联网搜索代理：支持自动回退（Exa 公开 MCP / 百度 / 搜狗 / DuckDuckGo / Bing 免密钥）、
 * Magpie 网关 MCP、SearXNG、Tavily、Brave Search、Exa、DeepSeek 与 Anthropic 原生搜索。
 * 浏览器只发 query，密钥仅保存在服务端配置或环境变量中。
 */

import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { load as loadHtml } from 'cheerio'

export type WebSearchEngine =
  | 'auto'
  | 'magpie'
  | 'exa-mcp'
  | 'baidu'
  | 'sogou'
  | 'duckduckgo'
  | 'bing'
  | 'searxng'
  | 'tavily'
  | 'brave'
  | 'exa'
  | 'deepseek'
  | 'anthropic'

export function isKeylessSearchEngine(engine: WebSearchEngine): boolean {
  return (
    engine === 'auto' ||
    engine === 'magpie' ||
    engine === 'exa-mcp' ||
    engine === 'baidu' ||
    engine === 'sogou' ||
    engine === 'duckduckgo' ||
    engine === 'bing' ||
    engine === 'searxng'
  )
}

export interface WebSearchOptions {
  readonly engine?: WebSearchEngine
  /** auto 模式下优先尝试的带密钥引擎，失败时自动回退免密钥链路 */
  readonly primaryEngine?: Exclude<WebSearchEngine, 'auto'>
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
  readonly provider?: string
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
const DEFAULT_EXA_MCP_BASE_URL = 'https://mcp.exa.ai/mcp'
const DEFAULT_BAIDU_BASE_URL = 'https://www.baidu.com'
const DEFAULT_SOGOU_BASE_URL = 'https://www.sogou.com'
const DEFAULT_DUCKDUCKGO_BASE_URL = 'https://html.duckduckgo.com'
const DEFAULT_BING_BASE_URL = 'https://www.bing.com'
const DEFAULT_BING_CN_BASE_URL = 'https://cn.bing.com'
const DEFAULT_SEARXNG_BASE_URL = 'http://127.0.0.1:8080'
const DEFAULT_MAGPIE_BASE_URL = 'http://127.0.0.1:3425'
const MAGPIE_WEB_SEARCH_MCP_PATH = '/mcp/magpie/web-search'
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const KEYLESS_COOLDOWN_MS = 5 * 60_000
const MAX_RATE_LIMIT_COOLDOWN_MS = 24 * 60 * 60_000
const MAX_SEARCH_RESPONSE_BYTES = 512 * 1024
const MAX_ERROR_BODY_BYTES = 4 * 1024
const MAX_QUERIES = 4
const MAX_RESULTS = 8

class WebSearchEngineError extends Error {
  readonly shouldCooldown: boolean
  readonly cooldownMs?: number

  constructor(
    message: string,
    options?: { readonly shouldCooldown?: boolean; readonly cooldownMs?: number },
  ) {
    super(message)
    this.name = 'WebSearchEngineError'
    this.shouldCooldown = options?.shouldCooldown ?? true
    if (options?.cooldownMs !== undefined) {
      this.cooldownMs = options.cooldownMs
    }
  }
}

const keylessCooldownUntil = new Map<string, number>()

/** 供测试隔离清理免密钥搜索引擎的冷却状态 */
export function resetWebSearchCooldowns(): void {
  keylessCooldownUntil.clear()
}

function getEngineCooldownUntil(key: string): number {
  return keylessCooldownUntil.get(key) ?? 0
}

function isEngineCoolingDown(key: string): boolean {
  const until = keylessCooldownUntil.get(key)
  return until !== undefined && Date.now() < until
}

function markEngineCooldown(key: string, durationMs = KEYLESS_COOLDOWN_MS): void {
  const effectiveMs = Math.max(1_000, Math.min(durationMs, MAX_RATE_LIMIT_COOLDOWN_MS))
  const nextUntil = Date.now() + effectiveMs
  const existing = keylessCooldownUntil.get(key) ?? 0
  if (nextUntil > existing) {
    keylessCooldownUntil.set(key, nextUntil)
  }
}

function clearEngineCooldown(key: string): void {
  keylessCooldownUntil.delete(key)
}

function parseRetryAfterMs(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after')?.trim()
  if (retryAfter !== undefined && retryAfter !== '') {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.max(seconds * 1000, KEYLESS_COOLDOWN_MS), MAX_RATE_LIMIT_COOLDOWN_MS)
    }
    const parsedDate = Date.parse(retryAfter)
    if (Number.isFinite(parsedDate)) {
      const delta = parsedDate - Date.now()
      if (delta > 0) {
        return Math.min(Math.max(delta, KEYLESS_COOLDOWN_MS), MAX_RATE_LIMIT_COOLDOWN_MS)
      }
    }
  }
  const resetHeader = headers.get('x-ratelimit-reset')?.trim()
  if (resetHeader !== undefined && resetHeader !== '') {
    const num = Number(resetHeader)
    if (Number.isFinite(num) && num > 0) {
      const targetMs = num > 1e12 ? num : num * 1000
      const delta = targetMs - Date.now()
      if (delta > 0) {
        return Math.min(Math.max(delta, KEYLESS_COOLDOWN_MS), MAX_RATE_LIMIT_COOLDOWN_MS)
      }
    }
  }
  return undefined
}

function scrubSecretText(text: string, secret?: string): string {
  if (secret === undefined || secret === '') return text
  return text.split(secret).join('[REDACTED]')
}

function sanitizeUpstreamErrorSnippet(raw: string, secret?: string): string {
  const stripped = raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return scrubSecretText(stripped, secret).slice(0, 200)
}

async function readResponseTextCapped(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const fallback = await response.text().catch(() => '')
    return fallback.slice(0, limit)
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < limit) {
      const { done, value } = await reader.read()
      if (done) break
      const remaining = limit - total
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining))
        total += remaining
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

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

function normalizePublicHttpUrl(raw: string, baseURL?: string): string | null {
  try {
    const parsed = baseURL !== undefined ? new URL(raw, baseURL) : new URL(raw)
    const normalized = parsed.toString()
    if (!isSafeHttpUrl(normalized)) return null
    return normalized
  } catch {
    return null
  }
}

function unwrapDuckDuckGoHref(rawHref: string, baseURL: string): string | null {
  try {
    const resolved = new URL(rawHref, baseURL)
    if (resolved.pathname.startsWith('/l/') || resolved.searchParams.has('uddg')) {
      const target = resolved.searchParams.get('uddg')
      if (target !== null && target.trim() !== '') {
        return normalizePublicHttpUrl(target.trim())
      }
    }
    return normalizePublicHttpUrl(resolved.toString())
  } catch {
    return null
  }
}

function unwrapBingHref(rawHref: string, baseURL: string): string | null {
  try {
    const resolved = new URL(rawHref, baseURL)
    if (resolved.hostname.endsWith('bing.com') && resolved.pathname.startsWith('/ck/a')) {
      const encoded = resolved.searchParams.get('u')
      if (encoded !== null && encoded.startsWith('a1') && encoded.length > 2) {
        const b64 = encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/')
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
        const decoded = Buffer.from(padded, 'base64').toString('utf8').trim()
        const unwrapped = normalizePublicHttpUrl(decoded)
        if (unwrapped !== null) return unwrapped
      }
    }
    return normalizePublicHttpUrl(resolved.toString())
  } catch {
    return null
  }
}

const LATIN_QUERY_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'what',
  'when',
  'where',
  'which',
  'how',
  'who',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'not',
  'but',
  'you',
  'your',
  'about',
  'into',
  'over',
  'after',
  'new',
  'latest',
  'official',
  'vs',
  'of',
  'in',
  'to',
  'on',
  'at',
  'by',
  'or',
  'is',
  'it',
  'as',
  'be',
  'an',
  'do',
])

const ZH_QUERY_FILLERS = new Set([
  '的',
  '了',
  '在',
  '和',
  '与',
  '及',
  '或',
  '是',
  '为',
  '对',
  '把',
  '被',
  '给',
  '从',
  '到',
  '年',
  '月',
  '日',
  '中',
  '上',
  '下',
  '新',
  '最',
  '全',
  '大',
  '小',
  '吗',
  '呢',
  '啊',
  '吧',
  '呀',
])

const zhWordSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null

function isSearchEngineEchoSource(source: WebSource): boolean {
  try {
    const parsed = new URL(source.url)
    const host = parsed.hostname.toLowerCase()
    const path = parsed.pathname.toLowerCase()
    if (
      (host === 'www.bing.com' || host === 'cn.bing.com' || host === 'bing.com') &&
      (path === '/search' || path.startsWith('/ck/'))
    ) {
      return true
    }
    if ((host === 'www.baidu.com' || host === 'baidu.com') && (path === '/s' || path === '/link')) {
      return true
    }
    if (
      (host === 'www.sogou.com' || host === 'sogou.com') &&
      (path === '/web' || path === '/sogou' || path === '/link')
    ) {
      return true
    }
    if (
      (host === 'duckduckgo.com' || host === 'html.duckduckgo.com') &&
      (path === '/' || path.startsWith('/html') || path.startsWith('/l/'))
    ) {
      return true
    }
  } catch {
    return true
  }
  const title = (source.title ?? '').trim()
  return /(?:-|\||_)\s*(?:必应搜索|百度搜索|搜狗搜索|Bing|DuckDuckGo)\s*$/i.test(title)
}

/** 从查询词提取有区分度的拉丁/数字与中文词项，用于识别免密钥引擎返回的反爬无关页面 */
export function extractQueryTerms(query: string): string[] {
  const lower = query.toLowerCase()
  const terms: string[] = []
  const seen = new Set<string>()
  const pushTerm = (term: string): void => {
    if (term === '' || seen.has(term)) return
    seen.add(term)
    terms.push(term)
  }

  for (const match of lower.matchAll(/[a-z0-9][a-z0-9._+-]*/g)) {
    const token = match[0].replace(/^[._+-]+|[._+-]+$/g, '')
    if (token.length < 2 || LATIN_QUERY_STOPWORDS.has(token)) continue
    pushTerm(token)
  }

  for (const match of lower.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = match[0]
    if (run.length < 2) continue
    if (run.length <= 4) {
      pushTerm(run)
      continue
    }
    if (zhWordSegmenter !== null) {
      let pendingSingle = ''
      const flushSingle = (): void => {
        if (pendingSingle.length >= 2) {
          pushTerm(pendingSingle)
        }
        pendingSingle = ''
      }
      for (const part of zhWordSegmenter.segment(run)) {
        const seg = part.segment
        if (seg.length >= 2) {
          flushSingle()
          pushTerm(seg)
        } else if (seg.length === 1 && !ZH_QUERY_FILLERS.has(seg)) {
          pendingSingle += seg
          if (pendingSingle.length >= 2) {
            pushTerm(pendingSingle)
            pendingSingle = ''
          }
        } else {
          flushSingle()
        }
      }
      flushSingle()
    } else {
      // 兜底：无 Intl.Segmenter 时使用滑动 2 字切分避免跨词错位
      for (let i = 0; i + 1 < run.length; i += 2) {
        pushTerm(run.slice(i, i + 2))
      }
    }
  }

  return terms
}

/**
 * 校验免密钥网页引擎返回的结果是否与 query 基本相关，
 * 用于拦截 Bing 等引擎在反爬触发时返回 HTTP 200 无关页面的“投毒”假结果。
 */
export function hasRelevantSearchResults(query: string, sources: readonly WebSource[]): boolean {
  if (sources.length === 0) return false
  const terms = extractQueryTerms(query)
  if (terms.length === 0) return true

  const sample = sources.slice(0, MAX_RESULTS)
  const latinTerms = terms.filter((term) => /^[a-z0-9]/.test(term))
  const cjkTerms = terms.filter((term) => /[\u4e00-\u9fff]/.test(term))
  const isCrossLanguageQuery = latinTerms.length > 0 && cjkTerms.length > 0

  const matchedUnion = new Set<string>()
  let maxSingleHits = 0
  let sourcesWithAnyHit = 0
  let validSampleCount = 0
  let crossLangMatch = false

  for (const source of sample) {
    // 排除搜索引擎自身“查询回声”页面，防止单条回声放行整组无关投毒结果
    if (isSearchEngineEchoSource(source)) continue
    validSampleCount += 1

    // 仅以标题与摘要文本作为相关性证据，避免 URL 查询串被投毒页面利用绕过守卫
    const textHaystack = `${source.title ?? ''} ${source.snippet ?? ''}`.toLowerCase()
    let hits = 0
    for (const term of terms) {
      if (textHaystack.includes(term)) {
        hits += 1
        matchedUnion.add(term)
      }
    }
    if (
      isCrossLanguageQuery &&
      hits >= 1 &&
      !/[\u4e00-\u9fff]/.test(textHaystack) &&
      latinTerms.some((term) => textHaystack.includes(term))
    ) {
      crossLangMatch = true
    }
    if (hits > maxSingleHits) maxSingleHits = hits
    if (hits > 0) sourcesWithAnyHit += 1
  }

  if (validSampleCount === 0) return false

  // 单词查询：要求至少有 1 条有效结果在标题/摘要中真实命中该词项，取消单结果无条件放行
  if (terms.length === 1) {
    return matchedUnion.size >= 1
  }

  // 单条有效结果：若为跨语言（中英混合查询命中英文结果中的数字/拉丁词）或两词查询命中其一，视为有效
  if (validSampleCount === 1) {
    if (maxSingleHits >= 2) return true
    if (crossLangMatch) return true
    if (terms.length === 2 && maxSingleHits >= 1) return true
    return false
  }

  // 多条结果：既要满足词项覆盖（单条命中 >=2 或多条联合覆盖 >=2），也要满足非垃圾占比（避免 1 条相关混入大量无关页）
  const hasCoverage =
    maxSingleHits >= 2 || (matchedUnion.size >= 2 && sourcesWithAnyHit >= 2) || crossLangMatch
  if (!hasCoverage) return false
  if (validSampleCount >= 3 && sourcesWithAnyHit * 2 < validSampleCount) {
    return false
  }
  return true
}

function cleanWebSnippet(raw: string): string {
  return raw
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:播报|暂停|百度快照|举报|查看全部)\s*/g, ' ')
    .replace(/\s*推荐您搜索.*$/, '')
    .replace(/\s*…?\s*阅读更多\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isBaiduInternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (host === 'nourl.ubs.baidu.com' || host.endsWith('.recommend_list.baidu.com')) {
      return true
    }
    if (
      (host === 'www.baidu.com' || host === 'baidu.com') &&
      (parsed.pathname === '/s' ||
        parsed.pathname === '/link' ||
        parsed.pathname.startsWith('/baidu.php') ||
        parsed.pathname.startsWith('/cache/'))
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

function isSogouInternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (
      (host === 'www.sogou.com' || host === 'sogou.com') &&
      (parsed.pathname === '/sogou' || parsed.pathname === '/web' || parsed.pathname === '/link')
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

function isBingInternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (
      (host === 'www.bing.com' || host === 'cn.bing.com' || host === 'bing.com') &&
      (parsed.pathname === '/search' || parsed.pathname.startsWith('/ck/'))
    ) {
      return true
    }
    return false
  } catch {
    return true
  }
}

const BAIDU_SKIP_TPLS = new Set([
  'wenda_generate',
  'recommend_list',
  'new_baikan_index',
  'rel_base_realtime',
])

function extractMcpTextLength(payload: Record<string, unknown>): number {
  const result = payload.result as { content?: unknown } | undefined
  if (!Array.isArray(result?.content)) return 0
  let total = 0
  for (const item of result.content) {
    if (typeof item === 'object' && item !== null) {
      const text = (item as { text?: unknown }).text
      if (typeof text === 'string') total += text.trim().length
    }
  }
  return total
}

function selectMcpJsonRpcPayload(
  candidates: readonly Record<string, unknown>[],
  expectedId: number,
): Record<string, unknown> | null {
  const matchingResponses = candidates.filter(
    (item) => item.id === expectedId && ('error' in item || 'result' in item),
  )
  const pool =
    matchingResponses.length > 0
      ? matchingResponses
      : candidates.filter((item) => 'error' in item || 'result' in item)
  if (pool.length === 0) return null
  // 若存在 JSON-RPC error 帧，优先暴露错误，避免被前置部分结果掩盖
  const errorFrame = pool.find(
    (item) => 'error' in item && item.error !== undefined && item.error !== null,
  )
  if (errorFrame !== undefined) return errorFrame
  // 多个 result 帧时优先选择携带正文内容的帧（防止尾部空保活/结束帧覆盖有效结果）
  const richFrames = pool.filter((item) => extractMcpTextLength(item) > 0)
  if (richFrames.length > 0) return richFrames[0]!
  return pool[pool.length - 1]!
}

function parseExaMcpPayload(rawText: string, expectedId = 1): Record<string, unknown> {
  const trimmed = rawText.trim()
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>
    }
    throw new Error('Exa MCP 返回了非对象 JSON')
  }

  // 按 SSE 规范以空行分隔事件块，合并同一事件内连续的 data: 行后再 JSON.parse
  const candidates: Record<string, unknown>[] = []
  const eventBlocks = trimmed.split(/\r?\n\r?\n/)
  for (const block of eventBlocks) {
    const dataLines: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue
      const content = line.startsWith('data: ') ? line.slice(6) : line.slice(5)
      dataLines.push(content)
    }
    if (dataLines.length === 0) continue
    const joined = dataLines.join('\n').trim()
    if (joined === '' || joined === '[DONE]') continue
    try {
      const parsed = JSON.parse(joined) as unknown
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        candidates.push(parsed as Record<string, unknown>)
      }
    } catch {
      // 兼容非空行分隔的单行多帧 SSE 流：逐行尝试解析
      for (const single of dataLines) {
        const piece = single.trim()
        if (piece === '' || piece === '[DONE]') continue
        try {
          const parsed = JSON.parse(piece) as unknown
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            candidates.push(parsed as Record<string, unknown>)
          }
        } catch {
          // 忽略非 JSON SSE 注释或保活行
        }
      }
    }
  }

  const selected = selectMcpJsonRpcPayload(candidates, expectedId)
  if (selected !== null) return selected
  throw new Error('Exa MCP 响应中未找到有效 JSON-RPC 数据')
}

function parseExaMcpTextBlocks(rawContent: string): WebSource[] {
  const sources: WebSource[] = []
  const seen = new Set<string>()
  const blocks = rawContent.split(/\n+(?=Title:\s)/g)
  for (const rawBlock of blocks) {
    const block = rawBlock.replace(/\n+---\s*$/g, '').trim()
    if (block === '') continue
    const urlMatch = /(?:^|\n)URL:\s*(\S+)/i.exec(block)
    const rawUrl = urlMatch?.[1]?.trim() ?? ''
    if (rawUrl === '') continue
    const url = normalizePublicHttpUrl(rawUrl)
    if (url === null || seen.has(url)) continue
    seen.add(url)

    const titleMatch = /^Title:\s*([\s\S]*?)(?=\nURL:\s)/i.exec(block)
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? ''
    const publishedMatch = /\nPublished:\s*([^\n]+)/i.exec(block)
    const publishedRaw = publishedMatch?.[1]?.trim() ?? ''
    const publishedAt =
      publishedRaw !== '' && publishedRaw.toLowerCase() !== 'n/a' ? publishedRaw : undefined
    const bodyMatch = /\n(?:Highlights|Text|Summary):\s*([\s\S]*)$/i.exec(block)
    const snippet = bodyMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? ''

    sources.push({
      url,
      ...(title !== '' ? { title: title.slice(0, 300) } : {}),
      ...(snippet !== '' ? { snippet: snippet.slice(0, 600) } : {}),
      ...(publishedAt !== undefined ? { publishedAt } : {}),
    })
  }
  return sources
}

async function runExaMcpSearch(
  query: string,
  options: {
    readonly apiKey?: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (options.apiKey !== undefined && options.apiKey !== '') {
    headers.authorization = `Bearer ${options.apiKey}`
  }
  const response = await options.fetchImpl(options.baseURL, {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'web_search_exa',
        arguments: {
          query,
          numResults: MAX_RESULTS,
        },
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody, options.apiKey)
    const cooldownMs = parseRetryAfterMs(response.headers)
    throw new WebSearchEngineError(
      `Exa MCP 搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
      { shouldCooldown: true, ...(cooldownMs !== undefined ? { cooldownMs } : {}) },
    )
  }

  const rawText = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  const payload = parseExaMcpPayload(rawText, 1)
  const rpcError = payload.error as { message?: unknown } | undefined
  if (rpcError !== undefined && rpcError !== null) {
    const errMsg =
      typeof rpcError.message === 'string' && rpcError.message !== ''
        ? sanitizeUpstreamErrorSnippet(rpcError.message, options.apiKey)
        : '未知 JSON-RPC 错误'
    throw new WebSearchEngineError(`Exa MCP 搜索错误：${errMsg}`, { shouldCooldown: true })
  }

  const resultObj = payload.result as { isError?: unknown; content?: unknown } | undefined
  const contentBlocks = Array.isArray(resultObj?.content) ? resultObj.content : []
  const textParts: string[] = []
  let totalChars = 0
  for (const item of contentBlocks) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    if (rec.type === 'text' && typeof rec.text === 'string' && rec.text.trim() !== '') {
      const trimmed = rec.text.trim()
      const remain = MAX_SEARCH_RESPONSE_BYTES - totalChars
      if (remain <= 0) break
      const slice = trimmed.slice(0, remain)
      textParts.push(slice)
      totalChars += slice.length
    }
  }
  if (resultObj?.isError === true) {
    const errDetail = sanitizeUpstreamErrorSnippet(textParts.join(' '), options.apiKey)
    throw new WebSearchEngineError(`Exa MCP 搜索返回错误：${errDetail || '未知错误'}`, {
      shouldCooldown: true,
    })
  }

  const combinedText = textParts.join('\n\n')
  const sources = parseExaMcpTextBlocks(combinedText)
  if (sources.length === 0) {
    throw new WebSearchEngineError(`Exa MCP 搜索没有返回结果（query: ${query}）`, {
      shouldCooldown: false,
    })
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'exa-mcp',
  }
}

async function runBaiduSearch(
  query: string,
  options: {
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/s?wd=${encodeURIComponent(query)}&rn=10`
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': BROWSER_USER_AGENT,
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody)
    throw new WebSearchEngineError(
      `百度搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
      { shouldCooldown: true },
    )
  }
  const finalUrl = response.url ?? ''
  const html = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  const $ = loadHtml(html)
  const pageTitle = $('title').first().text().trim()
  const containers =
    $('#content_left .c-container').length > 0 ? $('#content_left .c-container') : $('.c-container')
  const hasCaptchaContainer =
    $('form[action*="wappass"], #vcode, .pass-captcha, .vcode-body').length > 0
  const isBaiduBlocked =
    finalUrl.includes('wappass.baidu.com') ||
    (containers.length === 0 &&
      (hasCaptchaContainer ||
        /百度安全验证|网络不给力，请稍后重试|请输入验证码/i.test(pageTitle) ||
        /百度安全验证|wappass\.baidu\.com|网络不给力，请稍后重试|请输入验证码/i.test(html)))
  if (isBaiduBlocked) {
    throw new WebSearchEngineError('百度搜索触发安全验证，请稍后重试或切换其他引擎', {
      shouldCooldown: true,
    })
  }

  const sources: WebSource[] = []
  const seen = new Set<string>()
  containers.each((_, element) => {
    const $el = $(element)
    const tpl = $el.attr('tpl')?.trim() ?? ''
    if (tpl !== '' && BAIDU_SKIP_TPLS.has(tpl)) return
    if (
      $el.attr('data-cmatchid') !== undefined ||
      $el.find('.ec_tuiguang_pplink, [data-tuiguang]').length > 0
    ) {
      return
    }
    const link = $el.find('h3 a').first()
    const title = link.text().replace(/\s+/g, ' ').trim().slice(0, 300)
    if (title === '') return

    const rawMu = $el.attr('mu')?.trim() ?? ''
    const rawHref = link.attr('href')?.trim() ?? ''
    const candidateUrl = rawMu !== '' ? rawMu : rawHref
    if (candidateUrl === '') return
    const url = normalizePublicHttpUrl(candidateUrl, options.baseURL)
    if (url === null || isBaiduInternalUrl(url) || seen.has(url)) return
    seen.add(url)

    const targetedSnippet = $el
      .find(
        '[class*="content-right"], [class*="summary"], .c-abstract, .c-span-last p, .c-font-normal',
      )
      .first()
      .text()
    let snippet = cleanWebSnippet(targetedSnippet)
    if (snippet === '') {
      const clone = $el.clone()
      clone
        .find(
          'h3, script, style, .c-tools, [class*="source"], [class*="footer"], [class*="tts"], [class*="audio"]',
        )
        .remove()
      snippet = cleanWebSnippet(clone.text())
    }
    sources.push({
      url,
      title,
      ...(snippet !== '' ? { snippet: snippet.slice(0, 400) } : {}),
    })
  })
  if (sources.length === 0) {
    throw new WebSearchEngineError(`百度搜索没有返回结果（query: ${query}）`, {
      shouldCooldown: false,
    })
  }
  if (!hasRelevantSearchResults(query, sources)) {
    throw new WebSearchEngineError('百度搜索返回与查询无关的页面，疑似触发反爬限制', {
      shouldCooldown: false,
    })
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'baidu',
  }
}

async function runSogouSearch(
  query: string,
  options: {
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/web?query=${encodeURIComponent(query)}`
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': BROWSER_USER_AGENT,
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody)
    throw new WebSearchEngineError(
      `搜狗搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
      { shouldCooldown: true },
    )
  }
  const finalUrl = response.url ?? ''
  const html = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  const $ = loadHtml(html)
  const pageTitle = $('title').first().text().trim()
  const items =
    $('.results .vrwrap, .results .rb').length > 0
      ? $('.results .vrwrap, .results .rb')
      : $('.vrwrap, .rb')
  const hasCaptchaContainer =
    $('form[action*="antispider"], #seccodeForm, #seccodeInput').length > 0
  const isSogouBlocked =
    finalUrl.includes('antispider') ||
    (items.length === 0 &&
      (hasCaptchaContainer ||
        /antispider|请输入验证码|搜狗安全验证|您的访问过于频繁/i.test(pageTitle) ||
        /antispider|请输入验证码|搜狗安全验证|您的访问过于频繁/i.test(html)))
  if (isSogouBlocked) {
    throw new WebSearchEngineError('搜狗搜索触发安全验证，请稍后重试或切换其他引擎', {
      shouldCooldown: true,
    })
  }

  const sources: WebSource[] = []
  const seen = new Set<string>()
  items.each((_, element) => {
    const $el = $(element)
    const link = $el.find('h3 a').first()
    const title = link.text().replace(/\s+/g, ' ').trim().slice(0, 300)
    if (title === '') return

    const rawUrl =
      link.attr('data-url')?.trim() ||
      link.attr('data-shareurl')?.trim() ||
      link.attr('href')?.trim() ||
      ''
    if (rawUrl === '') return
    const url = normalizePublicHttpUrl(rawUrl, options.baseURL)
    if (url === null || isSogouInternalUrl(url) || seen.has(url)) return
    seen.add(url)

    const targetedSnippet = $el
      .find('.space-txt, .str-text-info, .text-layout, .ft, .star-wiki, .fz-mid, .txt-box, p')
      .first()
      .text()
    let snippet = cleanWebSnippet(targetedSnippet)
    if (snippet === '') {
      const clone = $el.clone()
      clone.find('h3, script, style, .citeurl, cite').remove()
      snippet = cleanWebSnippet(clone.text())
    }
    sources.push({
      url,
      title,
      ...(snippet !== '' ? { snippet: snippet.slice(0, 400) } : {}),
    })
  })
  if (sources.length === 0) {
    throw new WebSearchEngineError(`搜狗搜索没有返回结果（query: ${query}）`, {
      shouldCooldown: false,
    })
  }
  if (!hasRelevantSearchResults(query, sources)) {
    throw new WebSearchEngineError('搜狗搜索返回与查询无关的页面，疑似触发反爬限制', {
      shouldCooldown: false,
    })
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'sogou',
  }
}

async function runDuckDuckGoSearch(
  query: string,
  options: {
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/html/?q=${encodeURIComponent(query)}`
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': BROWSER_USER_AGENT,
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (response.status === 202) {
    throw new WebSearchEngineError(
      'DuckDuckGo 触发频率限制或人机校验，请切换其他引擎或配置 API Key',
      { shouldCooldown: true },
    )
  }
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody)
    throw new WebSearchEngineError(
      `DuckDuckGo 搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
      { shouldCooldown: true },
    )
  }
  const html = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  if (/anomaly-modal|bots use DuckDuckGo|Unfortunately, bots use DuckDuckGo/i.test(html)) {
    throw new WebSearchEngineError(
      'DuckDuckGo 触发频率限制或人机校验，请切换其他引擎或配置 API Key',
      { shouldCooldown: true },
    )
  }
  const $ = loadHtml(html)
  const sources: WebSource[] = []
  const seen = new Set<string>()
  $('.result, .web-result').each((_, element) => {
    const link = $(element).find('a.result__a').first()
    const rawHref = link.attr('href')?.trim() ?? ''
    if (rawHref === '') return
    const url = unwrapDuckDuckGoHref(rawHref, options.baseURL)
    if (url === null || seen.has(url)) return
    seen.add(url)
    const title = link.text().replace(/\s+/g, ' ').trim().slice(0, 300)
    const snippet = $(element).find('.result__snippet').first().text().replace(/\s+/g, ' ').trim()
    sources.push({
      url,
      ...(title !== '' ? { title } : {}),
      ...(snippet !== '' ? { snippet: snippet.slice(0, 400) } : {}),
    })
  })
  if (sources.length === 0) {
    throw new WebSearchEngineError(`DuckDuckGo 搜索没有返回结果（query: ${query}）`, {
      shouldCooldown: false,
    })
  }
  if (!hasRelevantSearchResults(query, sources)) {
    throw new WebSearchEngineError('DuckDuckGo 搜索返回与查询无关的页面，疑似触发反爬限制', {
      shouldCooldown: false,
    })
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'duckduckgo',
  }
}

async function runBingSearch(
  query: string,
  options: {
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/search?q=${encodeURIComponent(query)}&count=${MAX_RESULTS}&setlang=zh-Hans`
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'user-agent': BROWSER_USER_AGENT,
    },
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody)
    throw new WebSearchEngineError(
      `Bing 搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
      { shouldCooldown: true },
    )
  }
  const html = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  const $ = loadHtml(html)
  const sources: WebSource[] = []
  const seen = new Set<string>()
  $('li.b_algo').each((_, element) => {
    const link = $(element).find('h2 a').first()
    const rawHref = link.attr('href')?.trim() ?? ''
    if (rawHref === '') return
    const url = unwrapBingHref(rawHref, options.baseURL)
    if (url === null || isBingInternalUrl(url) || seen.has(url)) return
    seen.add(url)
    const title = link.text().replace(/\s+/g, ' ').trim().slice(0, 300)
    const rawSnippet = $(element)
      .find('.b_caption p, .b_algoSlug')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .replace(/\s*…?\s*阅读更多\s*$/, '')
      .trim()
    sources.push({
      url,
      ...(title !== '' ? { title } : {}),
      ...(rawSnippet !== '' ? { snippet: rawSnippet.slice(0, 400) } : {}),
    })
  })
  if (sources.length === 0) {
    throw new WebSearchEngineError(`Bing 搜索没有返回结果（query: ${query}）`, {
      shouldCooldown: false,
    })
  }
  if (!hasRelevantSearchResults(query, sources)) {
    throw new WebSearchEngineError('Bing 搜索返回与查询无关的页面，疑似触发反爬限制', {
      shouldCooldown: false,
    })
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'bing',
  }
}

async function runSearXNGSearch(
  query: string,
  options: {
    readonly apiKey?: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = `${options.baseURL}/search?q=${encodeURIComponent(query)}&format=json&categories=general`
  const headers: Record<string, string> = {
    accept: 'application/json',
  }
  if (options.apiKey !== undefined && options.apiKey !== '') {
    headers.authorization = `Bearer ${options.apiKey}`
  }
  const response = await options.fetchImpl(endpoint, {
    method: 'GET',
    redirect: 'error',
    headers,
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `SearXNG 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 300)}`}`,
    )
  }
  const value = (await response.json()) as unknown
  if (typeof value !== 'object' || value === null) {
    throw new Error('SearXNG 搜索上游返回了非对象响应')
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
    const url = normalizePublicHttpUrl(entry.url.trim())
    if (url === null || seen.has(url)) continue
    seen.add(url)
    sources.push({
      url,
      ...(typeof entry.title === 'string' && entry.title.trim() !== ''
        ? { title: entry.title.trim() }
        : {}),
      ...(typeof entry.content === 'string' && entry.content.trim() !== ''
        ? { snippet: entry.content.trim().slice(0, 400) }
        : {}),
      ...(typeof entry.publishedDate === 'string' && entry.publishedDate.trim() !== ''
        ? { publishedAt: entry.publishedDate.trim() }
        : {}),
    })
  }
  if (sources.length === 0) {
    throw new Error(`SearXNG 搜索没有返回结果（query: ${query}）`)
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'searxng',
  }
}

function isBlockedGatewayHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (normalized === 'metadata.google.internal' || normalized.endsWith('.internal')) return true
  if (isIP(normalized) === 4) {
    const parts = normalized.split('.').map((part) => Number(part))
    const [a, b] = parts
    return a === 0 || (a === 169 && b === 254) || a >= 224
  }
  if (isIP(normalized) === 6) {
    return (
      normalized === '::' ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('::ffff:169.254.') ||
      normalized.startsWith('::ffff:0.')
    )
  }
  return false
}

/**
 * 将 Magpie 网关根地址、模型 `/v1` 地址、子路径代理或完整 MCP 路径统一归一为 `/mcp/magpie/web-search`。
 * 同时强制校验协议（仅 http/https）、禁止内嵌凭据、禁止云元数据/链路本地地址（允许本机 loopback）。
 */
export function resolveMagpieSearchEndpoint(baseURL: string): string {
  const trimmed = baseURL.trim()
  const raw = trimmed !== '' ? trimmed : DEFAULT_MAGPIE_BASE_URL
  const parsed = new URL(raw)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Magpie 网关地址仅支持 http 或 https 协议')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Magpie 网关地址不允许包含内嵌账号密码')
  }
  if (isBlockedGatewayHost(parsed.hostname)) {
    throw new Error('Magpie 网关地址指向受禁主机或云元数据地址，已拒绝请求')
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  const lowerPath = cleanPath.toLowerCase()
  if (lowerPath.endsWith(MAGPIE_WEB_SEARCH_MCP_PATH)) {
    const prefix = cleanPath.slice(0, cleanPath.length - MAGPIE_WEB_SEARCH_MCP_PATH.length)
    parsed.pathname = `${prefix}${MAGPIE_WEB_SEARCH_MCP_PATH}`
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  }
  const strippedPrefix = cleanPath.replace(
    /(?:\/anthropic\/v1|\/v1\/chat\/completions|\/v1\/responses|\/v1\/messages|\/v1)$/i,
    '',
  )
  parsed.pathname =
    strippedPrefix.toLowerCase() === '/mcp'
      ? MAGPIE_WEB_SEARCH_MCP_PATH
      : `${strippedPrefix}${MAGPIE_WEB_SEARCH_MCP_PATH}`
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

function cleanMagpieSnippet(lines: readonly string[]): string {
  return lines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 500)
}

function parseMagpieHeaderLine(line: string): { title?: string; url: string } | null {
  // 标准格式：1. 标题 — https://example.com/...（兼容 — / – / -）
  const numbered = /^\s*\d+\.\s+(.+?)\s+[—–-]\s+(https?:\/\/\S+)\s*$/.exec(line)
  if (numbered?.[2] !== undefined) {
    const url = normalizePublicHttpUrl(numbered[2].replace(/[)>.,;]+$/, ''))
    if (url !== null) {
      const title = numbered[1]?.trim().slice(0, 300)
      return { url, ...(title !== undefined && title !== '' ? { title } : {}) }
    }
  }
  // Markdown 链接格式：1. [标题](https://example.com/...)
  const markdown = /^\s*(?:\d+\.|[-*])\s+\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(line)
  if (markdown?.[2] !== undefined) {
    const url = normalizePublicHttpUrl(markdown[2])
    if (url !== null) {
      const title = markdown[1]?.trim().slice(0, 300)
      return { url, ...(title !== undefined && title !== '' ? { title } : {}) }
    }
  }
  // 编号裸链接格式：1. https://example.com/...
  const numberedBare = /^\s*\d+\.\s+(https?:\/\/\S+)\s*$/.exec(line)
  if (numberedBare?.[1] !== undefined) {
    const url = normalizePublicHttpUrl(numberedBare[1].replace(/[)>.,;]+$/, ''))
    if (url !== null) return { url }
  }
  return null
}

const MAX_PARSED_MAGPIE_SOURCES = 64

/** 将 Magpie `web_search` MCP 工具返回的文本块解析为去重后的结构化来源（过滤非公网 URL）。 */
export function parseMagpieSearchText(text: string): WebSource[] {
  const sources: WebSource[] = []
  const seen = new Set<string>()
  const lines = text.split(/\r?\n/)
  let current: { title?: string; url: string; snippetLines: string[] } | null = null

  const flushCurrent = (): void => {
    if (current === null) return
    if (sources.length < MAX_PARSED_MAGPIE_SOURCES) {
      const snippet = cleanMagpieSnippet(current.snippetLines)
      sources.push({
        url: current.url,
        ...(current.title !== undefined ? { title: current.title } : {}),
        ...(snippet !== '' ? { snippet } : {}),
      })
    }
    current = null
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line === '') {
      continue
    }
    const header = parseMagpieHeaderLine(line)
    if (header !== null) {
      flushCurrent()
      if (!seen.has(header.url) && sources.length < MAX_PARSED_MAGPIE_SOURCES) {
        seen.add(header.url)
        current = {
          ...(header.title !== undefined ? { title: header.title } : {}),
          url: header.url,
          snippetLines: [],
        }
      }
      continue
    }
    if (current !== null) {
      current.snippetLines.push(line)
    }
  }
  flushCurrent()

  if (sources.length > 0) return sources

  // 兜底：若 Magpie 上游格式变更，提取正文中的公开 HTTP(S) 链接
  for (const match of text.matchAll(/https?:\/\/[^\s)>"']+/g)) {
    if (sources.length >= MAX_PARSED_MAGPIE_SOURCES) break
    const url = normalizePublicHttpUrl(match[0].replace(/[)>.,;]+$/, ''))
    if (url === null || seen.has(url)) continue
    seen.add(url)
    sources.push({ url })
  }
  return sources
}

async function runMagpieSearch(
  query: string,
  options: {
    readonly apiKey?: string
    readonly baseURL: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const endpoint = resolveMagpieSearchEndpoint(options.baseURL)
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  }
  if (options.apiKey !== undefined && options.apiKey !== '') {
    headers.authorization = `Bearer ${options.apiKey}`
  }
  const response = await options.fetchImpl(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'web_search',
        arguments: {
          query,
          count: MAX_RESULTS,
        },
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  })
  if (!response.ok) {
    const rawBody = await readResponseTextCapped(response, MAX_ERROR_BODY_BYTES).catch(() => '')
    const snippet = sanitizeUpstreamErrorSnippet(rawBody, options.apiKey)
    throw new Error(
      `Magpie 搜索上游 HTTP ${response.status}${snippet === '' ? '' : `: ${snippet}`}`,
    )
  }
  const rawText = await readResponseTextCapped(response, MAX_SEARCH_RESPONSE_BYTES)
  let record: Record<string, unknown>
  try {
    record = parseExaMcpPayload(rawText, 1)
  } catch {
    throw new Error('Magpie MCP 搜索流未返回合法 JSON-RPC 载荷')
  }
  if (typeof record.error === 'object' && record.error !== null) {
    const errObj = record.error as Record<string, unknown>
    const rawErrMsg =
      typeof errObj.message === 'string' && errObj.message.trim() !== ''
        ? errObj.message.trim()
        : JSON.stringify(record.error)
    throw new Error(
      `Magpie 搜索返回错误：${sanitizeUpstreamErrorSnippet(rawErrMsg, options.apiKey)}`,
    )
  }
  const resultObj =
    typeof record.result === 'object' && record.result !== null
      ? (record.result as Record<string, unknown>)
      : null
  if (resultObj === null) {
    throw new Error('Magpie 搜索上游缺少 result 字段')
  }
  const contentBlocks = Array.isArray(resultObj.content) ? resultObj.content : []
  const textParts: string[] = []
  let totalChars = 0
  for (const block of contentBlocks) {
    if (typeof block !== 'object' || block === null) continue
    const item = block as Record<string, unknown>
    if (typeof item.text === 'string' && item.text.trim() !== '') {
      const remain = MAX_SEARCH_RESPONSE_BYTES - totalChars
      if (remain <= 0) break
      const slice = item.text.trim().slice(0, remain)
      textParts.push(slice)
      totalChars += slice.length
    }
  }
  const combinedText = textParts.join('\n\n')
  if (resultObj.isError === true) {
    const safeDetail = sanitizeUpstreamErrorSnippet(combinedText, options.apiKey)
    throw new Error(`Magpie 搜索工具执行失败${safeDetail !== '' ? `：${safeDetail}` : ''}`)
  }
  const sources = parseMagpieSearchText(combinedText)
  if (sources.length === 0) {
    const safePreview = sanitizeUpstreamErrorSnippet(combinedText, options.apiKey).slice(0, 160)
    throw new Error(
      `Magpie 搜索没有返回结果（query: ${query}${safePreview !== '' ? `，响应：${safePreview}` : ''}）`,
    )
  }
  return {
    answer: summarizeSourcesAsAnswer(sources),
    sources: sources.slice(0, MAX_RESULTS),
    images: [],
    truncated: sources.length > MAX_RESULTS,
    provider: 'magpie',
  }
}

async function runSingleEngineSearch(
  query: string,
  engine: Exclude<WebSearchEngine, 'auto'>,
  options: {
    readonly apiKey: string
    readonly customBase?: string
    readonly model?: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const { apiKey, customBase, model, fetchImpl, timeoutMs } = options
  if (engine === 'magpie') {
    return runMagpieSearch(query, {
      ...(apiKey !== '' ? { apiKey } : {}),
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_MAGPIE_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'exa-mcp') {
    return runExaMcpSearch(query, {
      ...(apiKey !== '' ? { apiKey } : {}),
      baseURL:
        customBase !== undefined && customBase !== '' ? customBase : DEFAULT_EXA_MCP_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'baidu') {
    return runBaiduSearch(query, {
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BAIDU_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'sogou') {
    return runSogouSearch(query, {
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_SOGOU_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'duckduckgo') {
    return runDuckDuckGoSearch(query, {
      baseURL:
        customBase !== undefined && customBase !== '' ? customBase : DEFAULT_DUCKDUCKGO_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'bing') {
    return runBingSearch(query, {
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BING_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (engine === 'searxng') {
    return runSearXNGSearch(query, {
      ...(apiKey !== '' ? { apiKey } : {}),
      baseURL:
        customBase !== undefined && customBase !== '' ? customBase : DEFAULT_SEARXNG_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
  }
  if (apiKey === '') {
    throw new Error('尚未配置联网搜索 API Key')
  }
  if (engine === 'tavily') {
    const res = await runTavilySearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_TAVILY_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
    return { ...res, provider: 'tavily' }
  }
  if (engine === 'brave') {
    const res = await runBraveSearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BRAVE_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
    return { ...res, provider: 'brave' }
  }
  if (engine === 'exa') {
    const res = await runExaSearch(query, {
      apiKey,
      baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_EXA_BASE_URL,
      fetchImpl,
      timeoutMs,
    })
    return { ...res, provider: 'exa' }
  }
  if (engine === 'anthropic') {
    const res = await runSearch(query, {
      apiKey,
      baseURL:
        customBase !== undefined && customBase !== '' ? customBase : DEFAULT_ANTHROPIC_BASE_URL,
      model: model !== undefined && model.trim() !== '' ? model.trim() : DEFAULT_ANTHROPIC_MODEL,
      fetchImpl,
      timeoutMs,
    })
    return { ...res, provider: 'anthropic' }
  }
  const res = await runSearch(query, {
    apiKey,
    baseURL: customBase !== undefined && customBase !== '' ? customBase : DEFAULT_BASE_URL,
    model: model !== undefined && model.trim() !== '' ? model.trim() : DEFAULT_MODEL,
    fetchImpl,
    timeoutMs,
  })
  return { ...res, provider: 'deepseek' }
}

async function runAutoSearch(
  query: string,
  options: {
    readonly primaryEngine?: Exclude<WebSearchEngine, 'auto'>
    readonly apiKey: string
    readonly customBase?: string
    readonly model?: string
    readonly fetchImpl: typeof fetch
    readonly timeoutMs: number
  },
): Promise<WebSearchResult> {
  const errors: string[] = []
  const skippedCooldown: string[] = []
  const { primaryEngine, apiKey, customBase, model, fetchImpl, timeoutMs } = options
  const deadline = Date.now() + Math.max(100, timeoutMs)

  const getRemainingMs = (capMs: number): number => {
    const remaining = deadline - Date.now()
    return Math.min(remaining, capMs)
  }

  if (primaryEngine !== undefined && (isKeylessSearchEngine(primaryEngine) || apiKey !== '')) {
    const budget = getRemainingMs(timeoutMs)
    if (budget > 0) {
      try {
        return await runSingleEngineSearch(query, primaryEngine, {
          apiKey,
          ...(customBase !== undefined ? { customBase } : {}),
          ...(model !== undefined ? { model } : {}),
          fetchImpl,
          timeoutMs: budget,
        })
      } catch (error) {
        errors.push(
          `${primaryEngine}: ${scrubSecretText(error instanceof Error ? error.message : String(error), apiKey)}`,
        )
      }
    }
  }

  // 免密钥回退链：优先尝试 Exa 公开免密钥 MCP（免抓取、带正文高亮），
  // 限流或跨境不可达时依次回退百度、搜狗、DuckDuckGo 与 Bing 国际/国内站点；
  // 所有候选共享总 deadline 预算，按实时冷却状态跳过风控/限流中的引擎
  const keylessCandidates: ReadonlyArray<{
    readonly key: string
    readonly label: string
    readonly capMs: number
    readonly run: (budgetMs: number) => Promise<WebSearchResult>
  }> = [
    {
      key: 'exa-mcp',
      label: 'exa-mcp',
      capMs: 8_000,
      run: (budgetMs) =>
        runExaMcpSearch(query, {
          baseURL: DEFAULT_EXA_MCP_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
    {
      key: 'baidu',
      label: 'baidu',
      capMs: 8_000,
      run: (budgetMs) =>
        runBaiduSearch(query, {
          baseURL: DEFAULT_BAIDU_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
    {
      key: 'sogou',
      label: 'sogou',
      capMs: 8_000,
      run: (budgetMs) =>
        runSogouSearch(query, {
          baseURL: DEFAULT_SOGOU_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
    {
      key: 'duckduckgo',
      label: 'duckduckgo',
      capMs: 4_500,
      run: (budgetMs) =>
        runDuckDuckGoSearch(query, {
          baseURL: DEFAULT_DUCKDUCKGO_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
    {
      key: `bing:${DEFAULT_BING_BASE_URL}`,
      label: `bing(${DEFAULT_BING_BASE_URL})`,
      capMs: 10_000,
      run: (budgetMs) =>
        runBingSearch(query, {
          baseURL: DEFAULT_BING_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
    {
      key: `bing:${DEFAULT_BING_CN_BASE_URL}`,
      label: `bing(${DEFAULT_BING_CN_BASE_URL})`,
      capMs: 10_000,
      run: (budgetMs) =>
        runBingSearch(query, {
          baseURL: DEFAULT_BING_CN_BASE_URL,
          fetchImpl,
          timeoutMs: budgetMs,
        }),
    },
  ]

  const allCoolingDown = keylessCandidates.every((candidate) => isEngineCoolingDown(candidate.key))
  // 全员冷却时按冷却到期时间升序重试全部候选，避免截断丢弃 DuckDuckGo / Bing
  const orderedCandidates = allCoolingDown
    ? [...keylessCandidates].sort(
        (a, b) => getEngineCooldownUntil(a.key) - getEngineCooldownUntil(b.key),
      )
    : keylessCandidates

  for (const candidate of orderedCandidates) {
    if (!allCoolingDown && isEngineCoolingDown(candidate.key)) {
      skippedCooldown.push(candidate.label)
      continue
    }
    const budget = getRemainingMs(candidate.capMs)
    if (budget <= 0) {
      errors.push(`${candidate.label}: 超出总超时预算（${timeoutMs}ms）`)
      break
    }
    try {
      const result = await candidate.run(budget)
      clearEngineCooldown(candidate.key)
      return result
    } catch (error) {
      if (!(error instanceof WebSearchEngineError) || error.shouldCooldown) {
        const cooldownMs = error instanceof WebSearchEngineError ? error.cooldownMs : undefined
        markEngineCooldown(candidate.key, cooldownMs)
      }
      errors.push(
        `${candidate.label}: ${scrubSecretText(error instanceof Error ? error.message : String(error), apiKey)}`,
      )
    }
  }

  const skippedSuffix =
    skippedCooldown.length > 0 ? `；本轮跳过（冷却中）：${skippedCooldown.join('、')}` : ''
  throw new Error(`全部搜索引擎均失败：${errors.join('；')}${skippedSuffix}`)
}

export async function executeWebSearchQuery(
  query: string,
  options: WebSearchOptions,
): Promise<WebSearchResult> {
  const apiKey = options.apiKey?.trim() ?? ''
  const engine: WebSearchEngine = options.engine ?? 'deepseek'
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 60_000
  const customBase = options.baseURL?.trim().replace(/\/+$/, '')

  if (engine === 'auto') {
    return runAutoSearch(query, {
      ...(options.primaryEngine !== undefined ? { primaryEngine: options.primaryEngine } : {}),
      apiKey,
      ...(customBase !== undefined && customBase !== '' ? { customBase } : {}),
      ...(options.model !== undefined ? { model: options.model } : {}),
      fetchImpl,
      timeoutMs,
    })
  }

  return runSingleEngineSearch(query, engine, {
    apiKey,
    ...(customBase !== undefined && customBase !== '' ? { customBase } : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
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
      normalized.startsWith('::ffff:169.254.') ||
      normalized.startsWith('::ffff:192.168.') ||
      normalized.startsWith('::ffff:0.') ||
      /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(normalized)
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
      host.endsWith('.internal') ||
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
  const keyless = options.engine !== undefined && isKeylessSearchEngine(options.engine)
  if (!keyless && (apiKey === undefined || apiKey === '')) {
    return json(401, {
      error: '尚未启用联网搜索，请打开「设置 → 搜索」开启免密钥搜索或填写搜索引擎 API Key',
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
    const runOne = (query: string) =>
      executeWebSearchQuery(query, {
        ...options,
        ...(apiKey !== undefined ? { apiKey } : {}),
        fetchImpl,
      })
    // auto 模式多 query 时先执行首个 query 以实时刷新引擎冷却态，再并发其余 query，避免 4 路并发同时撞满限流引擎
    let results: WebSearchResult[]
    if ((options.engine ?? 'deepseek') === 'auto' && parsed.length > 1) {
      const first = await runOne(parsed[0]!)
      const rest = await Promise.all(parsed.slice(1).map((query) => runOne(query)))
      results = [first, ...rest]
    } else {
      results = await Promise.all(parsed.map((query) => runOne(query)))
    }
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
    const rawMsg = error instanceof Error ? error.message : String(error)
    return json(502, {
      error: scrubSecretText(rawMsg, apiKey),
    })
  }
}

export { sourceLabel }
