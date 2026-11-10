/** 场馆/城市背景图搜索:Wikimedia Commons,返回许可和署名,不冒充赛事现场图。 */

const API = 'https://commons.wikimedia.org/w/api.php'
const MAX_QUERY = 120

export interface EnvironmentImage {
  readonly url: string
  readonly sourceUrl: string
  readonly alt: string
  readonly width?: number
  readonly height?: number
  readonly license?: string
  readonly author?: string
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function bestPage(payload: unknown): EnvironmentImage | null {
  if (typeof payload !== 'object' || payload === null) return null
  const pages = (payload as { query?: { pages?: Record<string, unknown> } }).query?.pages
  if (typeof pages !== 'object' || pages === null) return null
  const candidates: EnvironmentImage[] = []
  for (const raw of Object.values(pages)) {
    if (typeof raw !== 'object' || raw === null) continue
    const page = raw as Record<string, unknown>
    const infos = page.imageinfo
    if (!Array.isArray(infos) || infos.length === 0) continue
    const info = infos[0] as Record<string, unknown>
    const url = typeof info.thumburl === 'string' ? info.thumburl : info.url
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) continue
    const meta =
      typeof info.extmetadata === 'object' && info.extmetadata !== null
        ? (info.extmetadata as Record<string, { value?: unknown }>)
        : {}
    const license =
      typeof meta.LicenseShortName?.value === 'string' ? meta.LicenseShortName.value : undefined
    const authorRaw = meta.Artist?.value
    candidates.push({
      url,
      sourceUrl: typeof info.descriptionurl === 'string' ? info.descriptionurl : url,
      alt: typeof page.title === 'string' ? stripHtml(page.title) : '场馆背景图',
      ...(typeof info.width === 'number' ? { width: info.width } : {}),
      ...(typeof info.height === 'number' ? { height: info.height } : {}),
      ...(license === undefined ? {} : { license: stripHtml(license) }),
      ...(typeof authorRaw === 'string' ? { author: stripHtml(authorRaw) } : {}),
    })
  }
  candidates.sort((a, b) => {
    const aScore = (a.width ?? 0) >= 1200 ? 1 : 0
    const bScore = (b.width ?? 0) >= 1200 ? 1 : 0
    return bScore - aScore
  })
  const first = candidates[0]
  if (first === undefined) return null
  if (!isSafeUrl(first.url)) return null
  return first
}

function isSafeUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && /(^|\.)wikimedia\.org$/.test(url.hostname)
  } catch {
    return false
  }
}

export async function handleEnvironmentImage(
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== 'POST') return json(405, { error: '只支持 POST' })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json(400, { error: '请求体不是合法 JSON' })
  }
  const query =
    typeof body === 'object' &&
    body !== null &&
    typeof (body as { query?: unknown }).query === 'string'
      ? (body as { query: string }).query.trim()
      : ''
  if (query === '') return json(400, { error: 'query 必须是非空字符串' })
  if (query.length > MAX_QUERY) return json(400, { error: 'query 不能超过 120 字符' })
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: query,
    gsrnamespace: '6',
    gsrlimit: '8',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata|size',
    iiurlwidth: '1600',
    format: 'json',
    origin: '*',
  })
  try {
    const response = await fetchImpl(`${API}?${params.toString()}`, {
      headers: { 'user-agent': 'AgenticCanvas/0.1 (local demo)' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return json(502, { error: `Wikimedia HTTP ${response.status}` })
    const image = bestPage(await response.json())
    if (image === null) return json(404, { error: '没有找到可用的场馆背景图' })
    return json(200, { image })
  } catch (error) {
    return json(502, { error: error instanceof Error ? error.message : String(error) })
  }
}
