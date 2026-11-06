/**
 * 真实 provider 的服务端代理:浏览器只请求同源 /api/*,API key 只在 server env。
 * 直接转发 provider 原生请求/SSE 响应,不解析业务内容。
 */

export type ProviderFetch = (url: string, init: RequestInit) => Promise<Response>

export interface ProviderProxyOptions {
  readonly openaiKey?: string
  readonly anthropicKey?: string
  readonly openaiBaseURL?: string
  readonly anthropicBaseURL?: string
  readonly fetchImpl?: ProviderFetch
}

const OPENAI_BASE = 'https://api.openai.com/v1'
const ANTHROPIC_BASE = 'https://api.anthropic.com/v1'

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

  const target = isOpenAI
    ? proxyUrl(request.url, options.openaiBaseURL ?? OPENAI_BASE, '/api/openai')
    : proxyUrl(request.url, options.anthropicBaseURL ?? ANTHROPIC_BASE, '/api/anthropic')
  const headers = new Headers(request.headers)
  headers.delete('authorization')
  headers.delete('x-api-key')
  if (isOpenAI) headers.set('authorization', `Bearer ${key}`)
  else headers.set('x-api-key', key)

  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
  const init = {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
  } as RequestInit & { duplex?: 'half' }
  if (init.body !== undefined) init.duplex = 'half'
  const upstream = await fetchImpl(target, init)

  // Node fetch 会自动解压上游 body;必须去掉压缩/长度头,否则浏览器会按 zstd/gzip 再解压失败
  const responseHeaders = new Headers(upstream.headers)
  responseHeaders.delete('content-encoding')
  responseHeaders.delete('content-length')
  responseHeaders.delete('transfer-encoding')
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  })
}
