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
})
