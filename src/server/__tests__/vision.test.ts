import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleVision } from '../vision.js'

afterEach(() => vi.unstubAllGlobals())

const request = (body: unknown): Request =>
  new Request('http://localhost/api/vision', { method: 'POST', body: JSON.stringify(body) })

describe('VLM provider', () => {
  it('未配置 key/model 时 503', async () => {
    expect(
      (await handleVision(request({ imageUrl: 'https://93.184.216.34/a.jpg' }), {})).status,
    ).toBe(503)
  })

  it('读取图片、调用 chat/completions 并解析 artDirection', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url)
        if (url.includes('/api/image')) throw new Error('unexpected')
        if (url.startsWith('https://93.184.216.34/')) {
          return new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          })
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '```json\n{"composition":"split","typography":"tech","caption":"科技海报","confidence":0.8,"rationale":["左文右图"]}\n```',
                },
              },
            ],
          }),
          { status: 200 },
        )
      }),
    )
    const response = await handleVision(request({ imageUrl: 'https://93.184.216.34/a.jpg' }), {
      apiKey: 'test-key',
      baseURL: 'https://vision.test/v1',
      model: 'vlm-test',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      provider: 'remote-vlm',
      artDirection: { composition: 'split', typography: 'tech' },
      caption: '科技海报',
    })
    expect(calls.some((url) => url.endsWith('/chat/completions'))).toBe(true)
  })

  it('上游非 200 返回 502, 由客户端降级', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('https://93.184.216.34/')) {
          return new Response(new Uint8Array([1]), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          })
        }
        return new Response('bad', { status: 500 })
      }),
    )
    const response = await handleVision(request({ imageUrl: 'https://93.184.216.34/a.jpg' }), {
      apiKey: 'k',
      baseURL: 'https://vision.test/v1',
      model: 'vlm-test',
    })
    expect(response.status).toBe(502)
  })
})
