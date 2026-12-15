import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  executeWebSearchQuery,
  handleWebSearch,
  hasRelevantSearchResults,
  isKeylessSearchEngine,
  resetWebSearchCooldowns,
} from '../web-search.js'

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

describe('keyless web search engines and relevance guard', () => {
  beforeEach(() => {
    resetWebSearchCooldowns()
  })

  it('识别 exa-mcp、baidu 与 sogou 为免密钥搜索引擎', () => {
    expect(isKeylessSearchEngine('exa-mcp')).toBe(true)
    expect(isKeylessSearchEngine('baidu')).toBe(true)
    expect(isKeylessSearchEngine('sogou')).toBe(true)
    expect(isKeylessSearchEngine('auto')).toBe(true)
    expect(isKeylessSearchEngine('tavily')).toBe(false)
  })

  it('解析 Exa 公开 MCP SSE 响应中的 Title / URL / Published / Highlights 并拦截错误', async () => {
    const sseBody = [
      'event: message',
      'data: ' +
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [
              {
                type: 'text',
                text: [
                  'Title: LoL Esports | Worlds 2026 Primer',
                  'URL: https://lolesports.com/en-US/news/worlds-2026-primer',
                  'Published: 2026-10-05T00:00:00.000Z',
                  'Author: N/A',
                  'Highlights:',
                  'Worlds has three stages: Play-In Stage (October 15-18), Swiss Stage (October 23-31) and Knockout Stage (November 3-14).',
                  '',
                  '---',
                  '',
                  'Title: 2026全球总决赛赛程日历',
                  'URL: https://weibo.com/5756404150/Rljtztvht',
                  'Published: N/A',
                  'Highlights:',
                  '入围赛：10月16日-10月19日，总决赛：11月15日。',
                ].join('\n'),
              },
            ],
          },
        }),
    ].join('\n')

    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response(sseBody, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
    )
    const result = await executeWebSearchQuery('英雄联盟 S16 2026 赛程', {
      engine: 'exa-mcp',
      fetchImpl,
    })
    expect(result.provider).toBe('exa-mcp')
    expect(result.sources).toEqual([
      {
        url: 'https://lolesports.com/en-US/news/worlds-2026-primer',
        title: 'LoL Esports | Worlds 2026 Primer',
        publishedAt: '2026-10-05T00:00:00.000Z',
        snippet:
          'Worlds has three stages: Play-In Stage (October 15-18), Swiss Stage (October 23-31) and Knockout Stage (November 3-14).',
      },
      {
        url: 'https://weibo.com/5756404150/Rljtztvht',
        title: '2026全球总决赛赛程日历',
        snippet: '入围赛：10月16日-10月19日，总决赛：11月15日。',
      },
    ])

    const errFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'rate limited' } }),
          {
            status: 200,
          },
        ),
    )
    await expect(
      executeWebSearchQuery('test query', { engine: 'exa-mcp', fetchImpl: errFetch }),
    ).rejects.toThrow('rate limited')
  })

  it('解析百度网页自然结果真实 mu 链接并过滤广告、站内占位与 UI 杂项', async () => {
    const html = `
      <div id="content_left">
        <div class="ad-card"><h3><a href="https://ad.example.com">推广广告</a></h3></div>
        <div class="c-container" data-cmatchid="123" mu="https://ad2.example.com">
          <h3><a href="https://ad2.example.com">商业推广</a></h3>
        </div>
        <div class="c-container" tpl="wenda_generate" mu="http://nourl.ubs.baidu.com/279">
          <h3><a href="http://nourl.ubs.baidu.com/279">AI 问答占位</a></h3>
        </div>
        <div class="c-container" tpl="www_index" mu="https://lol.qq.com/news/detail.shtml?docid=4750610389128168788">
          <h3><a href="http://www.baidu.com/link?url=abc">S16世界赛比赛时间公布-英雄联盟官方网站</a></h3>
          <div class="content-right_8Zs40">2026年9月26日拳头官方公布了2026英雄联盟S16全球总决赛的完整赛程，入围赛10月16日开赛 播报 暂停</div>
        </div>
        <div class="c-container" tpl="sg_kg_entity_san" mu="https://baike.baidu.com/item/2026%E8%8B%B1%E9%9B%84%E8%81%94%E7%9B%9F">
          <h3><a href="http://www.baidu.com/link?url=def">2026英雄联盟全球总决赛 - 百度百科</a></h3>
          <div class="baike-body">举办时间为2026年10月15日至11月15日，涵盖入围赛、瑞士轮与淘汰赛阶段。</div>
        </div>
      </div>
    `
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(html, { status: 200 }))
    const result = await executeWebSearchQuery('英雄联盟 S16 2026 赛程', {
      engine: 'baidu',
      fetchImpl,
    })
    expect(result.provider).toBe('baidu')
    expect(result.sources).toEqual([
      {
        url: 'https://lol.qq.com/news/detail.shtml?docid=4750610389128168788',
        title: 'S16世界赛比赛时间公布-英雄联盟官方网站',
        snippet:
          '2026年9月26日拳头官方公布了2026英雄联盟S16全球总决赛的完整赛程，入围赛10月16日开赛',
      },
      {
        url: 'https://baike.baidu.com/item/2026%E8%8B%B1%E9%9B%84%E8%81%94%E7%9B%9F',
        title: '2026英雄联盟全球总决赛 - 百度百科',
        snippet: '举办时间为2026年10月15日至11月15日，涵盖入围赛、瑞士轮与淘汰赛阶段。',
      },
    ])
  })

  it('百度命中安全验证页时抛出明确错误', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('<title>百度安全验证</title>', { status: 200 }),
    )
    await expect(
      executeWebSearchQuery('英雄联盟 S16 2026 赛程', { engine: 'baidu', fetchImpl }),
    ).rejects.toThrow('百度搜索触发安全验证')
  })

  it('解析搜狗网页结果并跳过站内搜索聚合链接', async () => {
    const html = `
      <div class="results">
        <div class="vrwrap">
          <h3><a href="https://www.sogou.com/sogou?query=s16">英雄联盟 S16_相关资讯</a></h3>
          <p class="space-txt">站内聚合</p>
        </div>
        <div class="vrwrap">
          <h3><a href="https://news.17173.com/content/10062026/020210487.shtml">2026《英雄联盟》S16 全球总决赛 10 月 16 日开赛</a></h3>
          <div class="space-txt">2026英雄联盟S16全球总决赛完整赛程公布，11月15日总决赛 推荐您搜索：S16赛程</div>
        </div>
      </div>
    `
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(html, { status: 200 }))
    const result = await executeWebSearchQuery('英雄联盟 S16 2026 赛程', {
      engine: 'sogou',
      fetchImpl,
    })
    expect(result.provider).toBe('sogou')
    expect(result.sources).toEqual([
      {
        url: 'https://news.17173.com/content/10062026/020210487.shtml',
        title: '2026《英雄联盟》S16 全球总决赛 10 月 16 日开赛',
        snippet: '2026英雄联盟S16全球总决赛完整赛程公布，11月15日总决赛',
      },
    ])
  })

  it('拒收 Bing 返回的反爬无关假结果并抛出明确错误', async () => {
    expect(
      hasRelevantSearchResults('英雄联盟 S16 2026 赛程', [
        {
          url: 'https://baike.baidu.com/item/hero',
          title: '英雄（2002年张艺谋执导的武侠电影）_百度百科',
          snippet: '张艺谋执导的武侠电影',
        },
        {
          url: 'https://lol.qq.com/main.shtml',
          title: '英雄联盟全新官方网站-腾讯游戏',
          snippet: '海量风格各异的英雄',
        },
      ]),
    ).toBe(false)

    const decoyHtml = `
      <li class="b_algo">
        <h2><a href="https://example.org/valve">远大阀门集团有限公司|阀门|高中低压阀门</a></h2>
        <div class="b_caption"><p>河北远大阀门集团有限公司主营高中低压阀门产品</p></div>
      </li>
      <li class="b_algo">
        <h2><a href="https://example.org/valve-baike">远大阀门集团有限公司_百度百科</a></h2>
        <div class="b_caption"><p>成立于1994年的阀门制造企业</p></div>
      </li>
    `
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(decoyHtml, { status: 200 }))
    await expect(
      executeWebSearchQuery('iPhone 17 Pro 价格 参数', { engine: 'bing', fetchImpl }),
    ).rejects.toThrow('无关的页面')
  })

  it('自动检索按 primary -> exa-mcp -> baidu -> sogou -> duckduckgo -> bing 顺序回退并去重', async () => {
    const html =
      '<li class="b_algo"><h2><a href="https://example.org/post">画布工作台</a></h2><div class="b_caption"><p>画布检索摘要</p></div></li>'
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
    expect(result.provider).toBe('bing')
    expect(result.sources).toEqual([
      { title: '画布工作台', url: 'https://example.org/post', snippet: '画布检索摘要' },
    ])
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
      'api.search.brave.com',
      'mcp.exa.ai',
      'www.baidu.com',
      'www.sogou.com',
      'html.duckduckgo.com',
      'www.bing.com',
    ])
  })

  it('Exa MCP 与百度失败后自动切到搜狗，并在冷却窗口内跳过失败引擎直接命中搜狗', async () => {
    const sogouHtml = `
      <div class="results">
        <div class="vrwrap">
          <h3><a href="https://lolesports.com/schedule">LoL Esports 2026 Schedule</a></h3>
          <div class="space-txt">League of Legends 2026 Worlds schedule and dates</div>
        </div>
      </div>
    `
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const host = new URL(String(input)).hostname
      if (host === 'mcp.exa.ai') {
        return new Response('rate limit', { status: 429 })
      }
      if (host === 'www.baidu.com') {
        return new Response('<title>百度安全验证</title>', { status: 200 })
      }
      if (host === 'www.sogou.com') {
        return new Response(sogouHtml, { status: 200 })
      }
      return new Response('', { status: 503 })
    })

    const first = await executeWebSearchQuery('League of Legends 2026 schedule', {
      engine: 'auto',
      fetchImpl,
    })
    expect(first.provider).toBe('sogou')
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
      'mcp.exa.ai',
      'www.baidu.com',
      'www.sogou.com',
    ])

    fetchImpl.mockClear()
    const second = await executeWebSearchQuery('League of Legends 2026 schedule', {
      engine: 'auto',
      fetchImpl,
    })
    expect(second.provider).toBe('sogou')
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
      'www.sogou.com',
    ])
  })
})
