/**
 * 服务端联网搜索代理：支持自动回退（DuckDuckGo / Bing 免密钥）、SearXNG、
 * Tavily、Brave Search、Exa、DeepSeek 与 Anthropic 原生搜索。
 * 浏览器只发 query，密钥仅保存在服务端配置或环境变量中。
 */

import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { load as loadHtml } from 'cheerio'

export type WebSearchEngine =
  'auto' | 'duckduckgo' | 'bing' | 'searxng' | 'tavily' | 'brave' | 'exa' | 'deepseek' | 'anthropic'

export function isKeylessSearchEngine(engine: WebSearchEngine): boolean {
  return engine === 'auto' || engine === 'duckduckgo' || engine === 'bing' || engine === 'searxng'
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
const DEFAULT_DUCKDUCKGO_BASE_URL = 'https://html.duckduckgo.com'
const DEFAULT_BING_BASE_URL = 'https://www.bing.com'
const DEFAULT_BING_CN_BASE_URL = 'https://cn.bing.com'
const DEFAULT_SEARXNG_BASE_URL = 'http://127.0.0.1:8080'
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DDG_COOLDOWN_MS = 5 * 60_000
const MAX_QUERIES = 4
const MAX_RESULTS = 8

let ddgCooldownUntil = 0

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
    const authHint =
      (response.status === 401 || response.status === 403) &&
      (options.baseURL.includes('deepseek.com') || options.baseURL.includes('anthropic.com'))
        ? '（提示：DeepSeek/Anthropic 原生联网搜索仅支持官方直连密钥，不支持第三方兼容网关密钥；可在「设置 → 搜索」切换为「自动」免密钥模式或配置独立搜索密钥）'
        : ''
    throw new Error(
      `搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 500)}`}${authHint}`,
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
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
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
    throw new Error('DuckDuckGo 触发频率限制或人机校验，请切换其他引擎或配置 API Key')
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `DuckDuckGo 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 300)}`}`,
    )
  }
  const html = await response.text()
  if (/anomaly-modal|bots use DuckDuckGo|Unfortunately, bots use DuckDuckGo/i.test(html)) {
    throw new Error('DuckDuckGo 触发频率限制或人机校验，请切换其他引擎或配置 API Key')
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
    const title = link.text().replace(/\s+/g, ' ').trim()
    const snippet = $(element).find('.result__snippet').first().text().replace(/\s+/g, ' ').trim()
    sources.push({
      url,
      ...(title !== '' ? { title } : {}),
      ...(snippet !== '' ? { snippet: snippet.slice(0, 400) } : {}),
    })
  })
  if (sources.length === 0) {
    throw new Error(`DuckDuckGo 搜索没有返回结果（query: ${query}）`)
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
    const body = await response.text().catch(() => '')
    throw new Error(
      `Bing 搜索上游 HTTP ${response.status}${body === '' ? '' : `: ${body.slice(0, 300)}`}`,
    )
  }
  const html = await response.text()
  const $ = loadHtml(html)
  const sources: WebSource[] = []
  const seen = new Set<string>()
  $('li.b_algo').each((_, element) => {
    const link = $(element).find('h2 a').first()
    const rawHref = link.attr('href')?.trim() ?? ''
    if (rawHref === '') return
    const url = unwrapBingHref(rawHref, options.baseURL)
    if (url === null || seen.has(url)) return
    seen.add(url)
    const title = link.text().replace(/\s+/g, ' ').trim()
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
    throw new Error(`Bing 搜索没有返回结果（query: ${query}）`)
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
  const { primaryEngine, apiKey, customBase, model, fetchImpl, timeoutMs } = options

  if (primaryEngine !== undefined && (isKeylessSearchEngine(primaryEngine) || apiKey !== '')) {
    try {
      return await runSingleEngineSearch(query, primaryEngine, {
        apiKey,
        ...(customBase !== undefined ? { customBase } : {}),
        ...(model !== undefined ? { model } : {}),
        fetchImpl,
        timeoutMs,
      })
    } catch (error) {
      errors.push(`${primaryEngine}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 免密钥回退链：优先尝试 DuckDuckGo（触发超时或人机校验后进入短暂冷却），再回退 Bing 国际/国内站点
  if (Date.now() >= ddgCooldownUntil) {
    try {
      return await runDuckDuckGoSearch(query, {
        baseURL: DEFAULT_DUCKDUCKGO_BASE_URL,
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 4500),
      })
    } catch (error) {
      ddgCooldownUntil = Date.now() + DDG_COOLDOWN_MS
      errors.push(`duckduckgo: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  for (const bingBase of [DEFAULT_BING_BASE_URL, DEFAULT_BING_CN_BASE_URL]) {
    try {
      return await runBingSearch(query, {
        baseURL: bingBase,
        fetchImpl,
        timeoutMs: Math.min(timeoutMs, 12_000),
      })
    } catch (error) {
      errors.push(`bing(${bingBase}): ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throw new Error(`全部搜索引擎均失败：${errors.join('；')}`)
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
    // 多 query 并发;每个 query 独立搜索,按 query 顺序合并去重来源
    const results = await Promise.all(
      parsed.map((query) =>
        executeWebSearchQuery(query, {
          ...options,
          ...(apiKey !== undefined ? { apiKey } : {}),
          fetchImpl,
        }),
      ),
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
