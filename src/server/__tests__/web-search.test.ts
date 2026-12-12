import { describe, expect, it, vi } from 'vitest'
import { executeWebSearchQuery, handleWebSearch } from '../web-search.js'

const fixture = {
  content: [
    { type: 'text', text: '这是一段搜索摘要。' },
    {
      type: 'web_search_tool_result',
      content: [
        {
          type: 'web_search_result',
          url: 'https://93.184.216.34/a',
          title: '来源 A',
          page_age: '2026-01-01',
        },
        { type: 'web_search_result', url: 'https://93.184.216.34/b', title: '来源 B' },
      ],
    },
  ],
}

const request = (body: unknown): Request =>
  new Request('http://local/api/web-search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('web-search server proxy', () => {
  it('调用 DeepSeek Anthropic 原生 web_search 并归一化来源', async () => {
    let upstreamBody: Record<string, unknown> | undefined
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/messages')) {
        upstreamBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return new Response(JSON.stringify(fixture), { status: 200 })
      }
      return new Response(
        '<html><head><meta property="og:image" content="https://cdn.example.com/racket.webp"></head></html>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      )
    }) as unknown as typeof fetch
    const response = await handleWebSearch(request({ queries: ['测试产品'] }), {
      apiKey: 'test-key',
      fetchImpl,
      baseURL: 'https://search.test/anthropic/v1',
      model: 'deepseek-chat',
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      answer: string
      sources: Array<{ url: string; title?: string }>
      truncated: boolean
      images: Array<{ url: string; sourceUrl: string }>
    }
    expect(body.answer).toContain('搜索摘要')
    expect(body.sources).toEqual([
      { url: 'https://93.184.216.34/a', title: '来源 A', publishedAt: '2026-01-01' },
      { url: 'https://93.184.216.34/b', title: '来源 B' },
    ])
    expect(body.truncated).toBe(false)
    expect(body.images[0]).toMatchObject({
      url: 'https://cdn.example.com/racket.webp',
      sourceUrl: 'https://93.184.216.34/a',
    })
    const tools = upstreamBody?.tools as Array<Record<string, unknown>>
    expect(tools[0]).toMatchObject({ type: 'web_search_20250305', name: 'web_search' })
  })

  it('从正文 img 提取多张照片并过滤 logo/头像', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/messages')) {
        return new Response(
          JSON.stringify({
            content: [
              {
                type: 'web_search_tool_result',
                content: [
                  {
                    type: 'web_search_result',
                    url: 'https://93.184.216.34/news',
                    title: '赛后返图',
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        )
      }
      return new Response(
        `<html><body>
          <img src="/static/logo.png">
          <img data-src="https://cdn.example.com/team-photo-1.jpg">
          <img src="https://cdn.example.com/team-photo-2.webp">
        </body></html>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      )
    }) as unknown as typeof fetch
    const response = await handleWebSearch(request({ queries: ['BLG T1 合照'] }), {
      apiKey: 'test-key',
      fetchImpl,
      baseURL: 'https://search.test/anthropic/v1',
      model: 'deepseek-chat',
    })
    const body = (await response.json()) as { images: Array<{ url: string }> }
    expect(body.images.map((image) => image.url)).toEqual([
      'https://cdn.example.com/team-photo-1.jpg',
      'https://cdn.example.com/team-photo-2.webp',
    ])
  })

  it('没有 key、空 query、上游错误都有明确错误', async () => {
    const noKey = await handleWebSearch(request({ queries: ['x'] }), {})
    expect(noKey.status).toBe(401)

    const empty = await handleWebSearch(request({ queries: [] }), { apiKey: 'k' })
    expect(empty.status).toBe(400)

    const long = await handleWebSearch(request({ queries: ['x'.repeat(201)] }), { apiKey: 'k' })
    expect(long.status).toBe(400)

    const fetchImpl = vi.fn(
      async () => new Response('nope', { status: 502 }),
    ) as unknown as typeof fetch
    const failed = await handleWebSearch(request({ queries: ['x'] }), { apiKey: 'k', fetchImpl })
    expect(failed.status).toBe(502)
  })
})

describe('web-search SSRF guard', () => {
  it('拒绝 IPv6 loopback、云元数据、私网和本地域名', async () => {
    const { isSafeHttpUrl } = await import('../web-search.js')
    expect(isSafeHttpUrl('http://[::1]/')).toBe(false)
    expect(isSafeHttpUrl('http://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isSafeHttpUrl('http://127.0.0.1/')).toBe(false)
    expect(isSafeHttpUrl('http://10.0.0.1/')).toBe(false)
    expect(isSafeHttpUrl('http://192.168.1.1/')).toBe(false)
    expect(isSafeHttpUrl('http://localhost/')).toBe(false)
    expect(isSafeHttpUrl('http://localtest.me/')).toBe(false)
    expect(isSafeHttpUrl('https://93.184.216.34/')).toBe(true)
  })
})

it('自动检索在首选引擎和 DuckDuckGo 不可用时切到 Bing 并去重', async () => {
  const html =
    '<li class="b_algo"><h2><a href="https://example.org/post">工作台</a></h2><div class="b_caption"><p>检索摘要</p></div></li>'
  const fetchImpl = vi.fn<typeof fetch>(async (input) =>
    String(input).includes('bing.com')
      ? new Response(html + html)
      : new Response('', { status: 503 }),
  )
  const result = await executeWebSearchQuery('画布', {
    engine: 'auto',
    primaryEngine: 'brave',
    apiKey: 'fixture',
    fetchImpl,
  })
  expect(result.sources).toEqual([
    { title: '工作台', url: 'https://example.org/post', snippet: '检索摘要' },
  ])
  expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
    'api.search.brave.com',
    'html.duckduckgo.com',
    'www.bing.com',
  ])
})
