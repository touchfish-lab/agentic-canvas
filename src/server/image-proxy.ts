/** 同源图片代理:解决新闻站防盗链/CORS, 同时做 SSRF 与大小限制。 */

import { assertSafeRemoteUrl, isSafeHttpUrl } from './web-search.js'

const MAX_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_REDIRECTS = 3

function imageResponse(body: ArrayBuffer, contentType: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': contentType,
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*',
    },
  })
}

export async function handleImageProxy(sourceUrl: string): Promise<Response> {
  let current = sourceUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafeHttpUrl(current) || !(await assertSafeRemoteUrl(current))) {
      return new Response(JSON.stringify({ error: '图片 URL 不安全' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })
    }
    let response: Response
    try {
      response = await fetch(current, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
      })
    } catch {
      return new Response(JSON.stringify({ error: '图片抓取失败' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null) break
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) {
      return new Response(JSON.stringify({ error: `图片源 HTTP ${response.status}` }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.startsWith('image/')) {
      return new Response(JSON.stringify({ error: '来源不是图片' }), {
        status: 415,
        headers: { 'content-type': 'application/json' },
      })
    }
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      return new Response(JSON.stringify({ error: '图片过大' }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      })
    }
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > MAX_IMAGE_BYTES) {
      return new Response(JSON.stringify({ error: '图片过大' }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      })
    }
    return imageResponse(buffer, contentType)
  }
  return new Response(JSON.stringify({ error: '图片重定向过多' }), {
    status: 502,
    headers: { 'content-type': 'application/json' },
  })
}
