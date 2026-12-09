/** 同源图片代理:解决新闻站防盗链/CORS, 同时做 SSRF 与大小限制。 */

import { assertSafeRemoteUrl, isSafeHttpUrl } from './web-search.js'

const MAX_IMAGE_BYTES = 6 * 1024 * 1024
const MAX_REDIRECTS = 3
const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
])

function imageResponse(body: Uint8Array, contentType: string): Response {
  return new Response(
    new Blob(
      [body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer],
      { type: contentType },
    ),
    {
      status: 200,
      headers: {
        'content-type': contentType,
        'content-length': String(body.byteLength),
        'cache-control': 'public, max-age=3600',
        'access-control-allow-origin': '*',
        'x-content-type-options': 'nosniff',
      },
    },
  )
}

async function readLimitedBody(response: Response): Promise<Uint8Array | 'too-large' | null> {
  const reader = response.body?.getReader()
  if (reader === undefined) return null
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel().catch(() => undefined)
        return 'too-large'
      }
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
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
      try {
        current = new URL(location, current).toString()
      } catch {
        return new Response(JSON.stringify({ error: '图片重定向地址无效' }), {
          status: 502,
          headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
        })
      }
      continue
    }
    if (!response.ok) {
      return new Response(JSON.stringify({ error: `图片源 HTTP ${response.status}` }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })
    }
    const contentType = (response.headers.get('content-type') ?? '')
      .split(';')[0]!
      .trim()
      .toLowerCase()
    // SVG 可携带脚本,不能作为同源图片直接返回
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
      return new Response(JSON.stringify({ error: '来源不是受支持的位图格式' }), {
        status: 415,
        headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
      })
    }
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      return new Response(JSON.stringify({ error: '图片过大' }), {
        status: 413,
        headers: { 'content-type': 'application/json' },
      })
    }
    const body = await readLimitedBody(response)
    if (body === 'too-large') {
      return new Response(JSON.stringify({ error: '图片过大' }), {
        status: 413,
        headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
      })
    }
    if (body === null) {
      return new Response(JSON.stringify({ error: '图片响应为空' }), {
        status: 502,
        headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff' },
      })
    }
    return imageResponse(body, contentType)
  }
  return new Response(JSON.stringify({ error: '图片重定向过多' }), {
    status: 502,
    headers: { 'content-type': 'application/json' },
  })
}
