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

  it('拒绝私网 URL, 不发起 fetch', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await handleImageProxy('http://127.0.0.1/a.png')).status).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })
})
