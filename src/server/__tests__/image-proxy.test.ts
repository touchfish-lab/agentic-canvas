import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleImageProxy } from '../image-proxy.js'

afterEach(() => vi.unstubAllGlobals())

describe('image proxy', () => {
  it('抓取公网图片并以同源响应返回', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'content-type': 'image/webp' },
          }),
      ),
    )
    const response = await handleImageProxy('https://93.184.216.34/team.webp')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('拒绝 SVG, 并返回 nosniff', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<svg></svg>', {
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
          }),
      ),
    )
    const response = await handleImageProxy('https://93.184.216.34/x.svg')
    expect(response.status).toBe(415)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('无 content-length 的超大流会立即中止', async () => {
    const chunk = new Uint8Array(1024 * 1024)
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                for (let i = 0; i < 7; i += 1) controller.enqueue(chunk)
                controller.close()
              },
            }),
            { status: 200, headers: { 'content-type': 'image/jpeg' } },
          ),
      ),
    )
    const response = await handleImageProxy('https://93.184.216.34/big.jpg')
    expect(response.status).toBe(413)
  })

  it('拒绝私网 URL, 不发起 fetch', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await handleImageProxy('http://127.0.0.1/a.png')).status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('跟随公网相对路径 302 重定向并返回目标位图', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: '/cdn/final.png' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([9, 8, 7]), {
          status: 200,
          headers: { 'content-type': 'image/png; charset=binary' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const response = await handleImageProxy('https://93.184.216.34/start')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://93.184.216.34/cdn/final.png')
  })

  it('拦截 302 重定向跳转至私网/云元数据地址（二次跳转 SSRF 防护）', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const response = await handleImageProxy('https://93.184.216.34/redir')
    expect(response.status).toBe(400)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('3xx 重定向携带畸形 Location 头时安全返回 502 JSON 且不抛出异常', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://[invalid-host' },
          }),
      ),
    )

    const response = await handleImageProxy('https://93.184.216.34/bad-loc')
    expect(response.status).toBe(502)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await response.json()).toEqual({ error: '图片重定向地址无效' })
  })

  it('3xx 缺失 Location 或重定向次数超限时返回 502', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 301 })),
    )
    const missingLocRes = await handleImageProxy('https://93.184.216.34/no-loc')
    expect(missingLocRes.status).toBe(502)

    const loopFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://93.184.216.34/loop' },
        }),
    )
    vi.stubGlobal('fetch', loopFetch)
    const tooManyRes = await handleImageProxy('https://93.184.216.34/loop')
    expect(tooManyRes.status).toBe(502)
    expect(loopFetch).toHaveBeenCalledTimes(4)
  })

  it('fetch 抛出网络异常、上游非 2xx、声明超大 content-length 及空响应体均返回安全状态码', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNRESET')
      }),
    )
    expect((await handleImageProxy('https://93.184.216.34/net-err.png')).status).toBe(502)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    )
    const notFoundRes = await handleImageProxy('https://93.184.216.34/missing.png')
    expect(notFoundRes.status).toBe(502)
    expect(await notFoundRes.json()).toEqual({ error: '图片源 HTTP 404' })

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array([1]), {
            status: 200,
            headers: {
              'content-type': 'image/png',
              'content-length': String(10 * 1024 * 1024),
            },
          }),
      ),
    )
    expect((await handleImageProxy('https://93.184.216.34/huge-header.png')).status).toBe(413)

    // 空响应体（body === null）
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          }),
      ),
    )
    const emptyBodyRes = await handleImageProxy('https://93.184.216.34/empty.png')
    expect(emptyBodyRes.status).toBe(502)
    expect(emptyBodyRes.headers.get('x-content-type-options')).toBe('nosniff')
  })
})
