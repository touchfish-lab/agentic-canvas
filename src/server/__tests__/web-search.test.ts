import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  executeWebSearchQuery,
  extractQueryTerms,
  handleWebSearch,
  hasRelevantSearchResults,
  isKeylessSearchEngine,
  parseMagpieSearchText,
  resetWebSearchCooldowns,
  resolveMagpieSearchEndpoint,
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

  it('Exa MCP 支持直接 JSON 成功响应、多行 SSE data、多事件挑选与 isError 拦截，且透传可选 Bearer 密钥', async () => {
    const jsonPayload = {
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [
          {
            type: 'text',
            text: 'Title: Direct JSON Result\nURL: https://example.org/direct\nHighlights:\nDirect JSON works.',
          },
        ],
      },
    }
    const authHeaders: Array<string | null> = []
    const jsonFetch = vi.fn<typeof fetch>(async (_input, init) => {
      authHeaders.push(new Headers(init?.headers).get('authorization'))
      return new Response(JSON.stringify(jsonPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const directRes = await executeWebSearchQuery('direct json', {
      engine: 'exa-mcp',
      apiKey: 'exa-secret-key',
      fetchImpl: jsonFetch,
    })
    expect(directRes.sources[0]?.url).toBe('https://example.org/direct')
    expect(authHeaders).toEqual(['Bearer exa-secret-key'])

    // 多行格式化 SSE data 与尾部空事件/通知帧不丢弃有效结果
    const prettyJsonLines = JSON.stringify(jsonPayload, null, 2)
      .split('\n')
      .map((line) => `data: ${line}`)
      .join('\n')
    const multiEventSse = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}',
      '',
      'event: message',
      prettyJsonLines,
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":""}]}}',
    ].join('\n')
    const sseRes = await executeWebSearchQuery('multiline sse', {
      engine: 'exa-mcp',
      fetchImpl: vi.fn<typeof fetch>(
        async () =>
          new Response(multiEventSse, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          }),
      ),
    })
    expect(sseRes.sources[0]?.url).toBe('https://example.org/direct')

    // isError: true 应抛出错误并脱敏密钥
    const isErrFetch = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              isError: true,
              content: [{ type: 'text', text: 'failed with exa-secret-key' }],
            },
          }),
          { status: 200 },
        ),
    )
    await expect(
      executeWebSearchQuery('err', {
        engine: 'exa-mcp',
        apiKey: 'exa-secret-key',
        fetchImpl: isErrFetch,
      }),
    ).rejects.toThrow(/\[REDACTED\]/)
  })

  it('Exa MCP 429 遵循 Retry-After 冷却窗口，且到期后自动恢复；全员冷却时仍覆盖 cn.bing.com 与全部引擎', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-15T00:00:00Z'))
      const cnBingHtml =
        '<li class="b_algo"><h2><a href="https://example.org/cn-ok">画布架构指南</a></h2><div class="b_caption"><p>画布架构指南详述</p></div></li>'
      let exaCalls = 0
      let cnBingAvailable = false
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const host = new URL(String(input)).hostname
        if (host === 'mcp.exa.ai') {
          exaCalls += 1
          return new Response('rate limit', {
            status: 429,
            headers: { 'retry-after': '3600' },
          })
        }
        if (host === 'cn.bing.com' && cnBingAvailable) {
          return new Response(cnBingHtml, { status: 200 })
        }
        return new Response('', { status: 503 })
      })

      // 第一轮全部失败，抛出聚合错误并冷却全部 6 个候选
      await expect(executeWebSearchQuery('画布', { engine: 'auto', fetchImpl })).rejects.toThrow(
        '全部搜索引擎均失败',
      )
      expect(exaCalls).toBe(1)

      // 10 分钟后（> 默认 5 分钟，但 < Retry-After 3600s）：exa-mcp 仍在冷却中，cn.bing.com 恢复后可被命中
      vi.advanceTimersByTime(10 * 60_000)
      cnBingAvailable = true
      const second = await executeWebSearchQuery('画布', { engine: 'auto', fetchImpl })
      expect(second.provider).toBe('bing')
      expect(exaCalls).toBe(1)

      // 回到全员冷却窗口内（立即再次全 503 后仅让 cn.bing.com 恢复），验证不再 slice(0,3) 丢弃 Bing
      cnBingAvailable = false
      await expect(executeWebSearchQuery('画布', { engine: 'auto', fetchImpl })).rejects.toThrow(
        '全部搜索引擎均失败',
      )
      cnBingAvailable = true
      const allCooledRecovery = await executeWebSearchQuery('画布', { engine: 'auto', fetchImpl })
      expect(allCooledRecovery.provider).toBe('bing')

      // 超过 3600s 后 exa-mcp 冷却到期自动恢复尝试
      vi.advanceTimersByTime(3601 * 1000)
      cnBingAvailable = true
      await executeWebSearchQuery('画布', { engine: 'auto', fetchImpl })
      expect(exaCalls).toBeGreaterThanOrEqual(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('相关性守卫拦截 URL 回声与单条无关页、不误杀跨语言结果、且分词不产生噪声词', async () => {
    const terms = extractQueryTerms('2026 英雄联盟全球总决赛赛程')
    expect(terms).not.toContain('赛赛')
    expect(terms).toContain('2026')
    expect(terms).toContain('赛程')

    // 1) URL 含查询词但标题摘要无关 -> 必须拦截
    expect(
      hasRelevantSearchResults('iPhone 17 Pro 价格 参数', [
        {
          url: 'https://iphone-17.example.com/pro-%E4%BB%B7%E6%A0%BC',
          title: '远大阀门集团有限公司',
          snippet: '主营阀门制造',
        },
      ]),
    ).toBe(false)

    // 2) Bing 搜索页查询回声 + 2 条无关投毒结果 -> 必须拦截
    expect(
      hasRelevantSearchResults('英雄联盟 S16 2026 赛程', [
        {
          url: 'https://www.bing.com/search?q=%E8%8B%B1%E9%9B%84%E8%81%94%E7%9B%9F+S16+2026+%E8%B5%9B%E7%A8%8B',
          title: '英雄联盟 S16 2026 赛程 - 必应搜索',
          snippet: '相关搜索',
        },
        {
          url: 'https://example.org/movie',
          title: '英雄（电影）',
          snippet: '张艺谋武侠电影',
        },
        {
          url: 'https://example.org/valve',
          title: '远大阀门集团',
          snippet: '高中低压阀门',
        },
      ]),
    ).toBe(false)

    // 3) 单词项 + 单条完全无关结果 -> 不再无条件放行
    expect(
      hasRelevantSearchResults('英雄', [
        {
          url: 'https://example.org/valve',
          title: '远大阀门集团有限公司',
          snippet: '高中低压阀门制造',
        },
      ]),
    ).toBe(false)

    // 4) 合法跨语言英文结果 & 两词查询单条命中 -> 放行
    expect(
      hasRelevantSearchResults('英雄联盟 S16 2026 赛程', [
        {
          url: 'https://lolesports.com/news/dev/worlds-2026-format',
          title: 'Dev: Worlds 2026',
          snippet: 'A look at the updated competitive calendar.',
        },
      ]),
    ).toBe(true)
    expect(
      hasRelevantSearchResults('S16 赛程', [
        {
          url: 'https://weibo.com/x',
          title: '2026全球总决赛赛程日历',
          snippet: '入围赛10月16日，总决赛11月15日。',
        },
      ]),
    ).toBe(true)

    // 5) 相关性守卫拒绝不把引擎拉入 5 分钟全站冷却
    const decoyBaiduHtml = `
      <div id="content_left">
        <div class="c-container" mu="https://example.org/valve">
          <h3><a href="http://www.baidu.com/link?url=v">远大阀门集团</a></h3>
          <div class="content-right">阀门制造</div>
        </div>
      </div>
    `
    const goodBaiduHtml = `
      <div id="content_left">
        <div class="c-container" mu="https://example.org/canvas-guide">
          <h3><a href="http://www.baidu.com/link?url=ok">Agentic Canvas 画布架构指南</a></h3>
          <div class="content-right">Canvas 画布架构与工具协议说明</div>
        </div>
      </div>
    `
    const sogouOkHtml = `
      <div class="results">
        <div class="vrwrap">
          <h3><a href="https://example.org/sogou-ok">iPhone 17 Pro 价格参数一览</a></h3>
          <div class="space-txt">iPhone 17 Pro 价格与核心参数</div>
        </div>
      </div>
    `
    let baiduHitCount = 0
    const guardFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('mcp.exa.ai')) return new Response('', { status: 503 })
      if (url.includes('baidu.com')) {
        baiduHitCount += 1
        return new Response(url.includes('Canvas') ? goodBaiduHtml : decoyBaiduHtml, {
          status: 200,
        })
      }
      if (url.includes('sogou.com')) return new Response(sogouOkHtml, { status: 200 })
      return new Response('', { status: 503 })
    })

    const first = await executeWebSearchQuery('iPhone 17 Pro 价格 参数', {
      engine: 'auto',
      fetchImpl: guardFetch,
    })
    expect(first.provider).toBe('sogou')
    const second = await executeWebSearchQuery('Canvas 画布架构', {
      engine: 'auto',
      fetchImpl: guardFetch,
    })
    expect(second.provider).toBe('baidu')
    expect(baiduHitCount).toBe(2)
  })

  it('过滤搜狗/百度 /link 跳转链接、拦截内网/云元数据来源 URL，且风控检测不误杀正文含“百度安全验证”的合法结果', async () => {
    // 1) 搜狗相对 /link?url= 被跳过，优先采用 data-url 真实链接
    const sogouHtml = `
      <div class="results">
        <div class="vrwrap">
          <h3><a href="/link?url=jump-only">OpenAI API documentation 跳转包装</a></h3>
          <div class="space-txt">OpenAI API documentation</div>
        </div>
        <div class="vrwrap">
          <h3><a data-url="https://platform.openai.com/docs" href="/link?url=wrapped">OpenAI API documentation</a></h3>
          <div class="space-txt">Official OpenAI API documentation guide</div>
        </div>
      </div>
    `
    const sogouRes = await executeWebSearchQuery('OpenAI API documentation', {
      engine: 'sogou',
      fetchImpl: vi.fn<typeof fetch>(async () => new Response(sogouHtml, { status: 200 })),
    })
    expect(sogouRes.sources.map((s) => s.url)).toEqual(['https://platform.openai.com/docs'])

    // 2) 百度正文含“百度安全验证”但页面含有效 c-container 时不误杀，且过滤云元数据 URL
    const baiduHtml = `
      <html><head><title>百度安全验证 怎么解决_百度搜索</title></head><body>
      <div id="content_left">
        <div class="c-container" mu="http://169.254.169.254/latest/meta-data/">
          <h3><a href="http://169.254.169.254/latest/meta-data/">百度安全验证 云元数据</a></h3>
          <div class="content-right">不应该进入结果</div>
        </div>
        <div class="c-container" mu="https://help.example.org/baidu-verify">
          <h3><a href="http://www.baidu.com/link?url=ok">百度安全验证 怎么解决 官方说明</a></h3>
          <div class="content-right">百度安全验证怎么解决的完整操作步骤与原因说明</div>
        </div>
      </div>
      </body></html>
    `
    const baiduRes = await executeWebSearchQuery('百度安全验证 怎么解决', {
      engine: 'baidu',
      fetchImpl: vi.fn<typeof fetch>(async () => new Response(baiduHtml, { status: 200 })),
    })
    expect(baiduRes.sources.map((s) => s.url)).toEqual(['https://help.example.org/baidu-verify'])

    // 3) Exa MCP 返回云元数据与内网 URL 时一律过滤
    const ssrfExa = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: {
        content: [
          {
            type: 'text',
            text: [
              'Title: Meta',
              'URL: http://169.254.169.254/latest/meta-data/',
              'Highlights: secret',
              '',
              'Title: Google Meta',
              'URL: http://metadata.google.internal/computeMetadata/v1/',
              'Highlights: secret',
              '',
              'Title: Public',
              'URL: https://example.org/safe-doc',
              'Highlights: safe content',
            ].join('\n'),
          },
        ],
      },
    })
    const exaRes = await executeWebSearchQuery('safe doc', {
      engine: 'exa-mcp',
      fetchImpl: vi.fn<typeof fetch>(async () => new Response(ssrfExa, { status: 200 })),
    })
    expect(exaRes.sources.map((s) => s.url)).toEqual(['https://example.org/safe-doc'])
  })

  it('auto 链严格遵守总 timeoutMs 预算，且多 query 不会重复并发撞满限流引擎', async () => {
    // 1) 总超时预算：传入 200ms 时不会累加放大
    const slowFetch = vi.fn<typeof fetch>(async (_input, init) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 150)
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(new Error('aborted'))
          },
          { once: true },
        )
      })
      return new Response('', { status: 503 })
    })
    const started = Date.now()
    await expect(
      executeWebSearchQuery('timeout test', {
        engine: 'auto',
        timeoutMs: 250,
        fetchImpl: slowFetch,
      }),
    ).rejects.toThrow('全部搜索引擎均失败')
    expect(Date.now() - started).toBeLessThan(1_000)

    // 2) handleWebSearch 多 query 在 auto 模式下首个 query 触发 exa-mcp 429 冷却后，后续 3 个 query 不再重复请求 exa-mcp
    resetWebSearchCooldowns()
    let exaHits = 0
    const multiFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.includes('mcp.exa.ai')) {
        exaHits += 1
        return new Response('rate limit', { status: 429 })
      }
      if (url.includes('baidu.com')) {
        const q = decodeURIComponent(new URL(url).searchParams.get('wd') ?? '')
        return new Response(
          `<div id="content_left"><div class="c-container" mu="https://example.org/${encodeURIComponent(q)}"><h3><a href="https://example.org/ok">${q} 指南</a></h3><div class="content-right">${q} 官方说明</div></div></div>`,
          { status: 200 },
        )
      }
      return new Response('', { status: 404 })
    })
    const multiRes = await handleWebSearch(
      request({ queries: ['查询甲', '查询乙', '查询丙', '查询丁'] }),
      { engine: 'auto', fetchImpl: multiFetch },
    )
    expect(multiRes.status).toBe(200)
    expect(exaHits).toBe(1)
  })
})

describe('magpie gateway MCP web search', () => {
  beforeEach(() => {
    resetWebSearchCooldowns()
  })

  it('将根地址、模型 /v1、子路径代理与大小写变体统一归一为 /mcp/magpie/web-search，并拦截非 HTTP、内嵌凭据与云元数据地址', () => {
    expect(resolveMagpieSearchEndpoint('')).toBe('http://127.0.0.1:3425/mcp/magpie/web-search')
    expect(resolveMagpieSearchEndpoint('http://127.0.0.1:3425/v1')).toBe(
      'http://127.0.0.1:3425/mcp/magpie/web-search',
    )
    expect(resolveMagpieSearchEndpoint('https://gw.example.com/proxy/v1/')).toBe(
      'https://gw.example.com/proxy/mcp/magpie/web-search',
    )
    expect(resolveMagpieSearchEndpoint('http://127.0.0.1:3425/mcp/proxy/v1')).toBe(
      'http://127.0.0.1:3425/mcp/proxy/mcp/magpie/web-search',
    )
    expect(resolveMagpieSearchEndpoint('https://gw.example.com/MCP/magpie/web-search')).toBe(
      'https://gw.example.com/mcp/magpie/web-search',
    )
    expect(resolveMagpieSearchEndpoint('http://127.0.0.1:3425/mcp/')).toBe(
      'http://127.0.0.1:3425/mcp/magpie/web-search',
    )

    expect(() => resolveMagpieSearchEndpoint('ftp://127.0.0.1:3425/v1')).toThrow(/http 或 https/)
    expect(() => resolveMagpieSearchEndpoint('http://user:pw@127.0.0.1:3425/v1')).toThrow(
      /账号密码/,
    )
    expect(() => resolveMagpieSearchEndpoint('http://169.254.169.254/v1')).toThrow(/受禁主机/)
    expect(() => resolveMagpieSearchEndpoint('http://metadata.google.internal/v1')).toThrow(
      /受禁主机/,
    )
  })

  it('校验 count=8、本机免密不发 Authorization、SSE 多行与前置通知解析，并拒绝后置 error 帧', async () => {
    let seenUrl = ''
    let seenAuth: string | null = 'unset'
    let seenCount: unknown
    const jsonFetch = vi.fn<typeof fetch>(async (input, init) => {
      seenUrl = String(input)
      seenAuth = new Headers(init?.headers).get('authorization')
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        params?: { arguments?: { count?: unknown } }
      }
      seenCount = body.params?.arguments?.count
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [
              {
                type: 'text',
                text: [
                  '1. OpenAI API Docs — https://platform.openai.com/docs',
                  'Official API documentation and quickstart.',
                  '',
                  '2. [Anthropic Docs](https://docs.anthropic.com/en/docs)',
                  'Claude API reference.',
                ].join('\n'),
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const res = await executeWebSearchQuery('API docs', {
      engine: 'magpie',
      baseURL: 'http://127.0.0.1:3425/v1',
      fetchImpl: jsonFetch,
    })
    expect(isKeylessSearchEngine('magpie')).toBe(true)
    expect(seenUrl).toBe('http://127.0.0.1:3425/mcp/magpie/web-search')
    expect(seenAuth).toBeNull()
    expect(seenCount).toBe(8)
    expect(res.provider).toBe('magpie')
    expect(res.sources.map((s) => s.url)).toEqual([
      'https://platform.openai.com/docs',
      'https://docs.anthropic.com/en/docs',
    ])

    // SSE：通知帧在前 + 跨多行 data + 忽略非匹配 id=99 帧
    const multiLinePayload = JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: '1. Fresh — https://example.org/fresh\nSnippet' }],
        },
      },
      null,
      2,
    )
      .split('\n')
      .map((line) => `data: ${line}`)
      .join('\n')
    const sseStream = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":99,"result":{"content":[{"type":"text","text":"1. Stale — https://example.org/stale"}]}}',
      '',
      'event: message',
      multiLinePayload,
    ].join('\n')
    let sseAuth: string | null = null
    const sseRes = await executeWebSearchQuery('fresh', {
      engine: 'magpie',
      baseURL: 'https://gw.example.com',
      apiKey: 'mpk-secret-999',
      fetchImpl: vi.fn<typeof fetch>(async (_input, init) => {
        sseAuth = new Headers(init?.headers).get('authorization')
        return new Response(sseStream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }),
    })
    expect(sseAuth).toBe('Bearer mpk-secret-999')
    expect(sseRes.sources.map((s) => s.url)).toEqual(['https://example.org/fresh'])

    // SSE 先发部分 result 再发同 id 的 error 帧 -> 必须抛出错误而不是静默成功
    const errAfterResultSse = [
      'event: message',
      'data: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"1. Partial — https://example.org/p"}]}}',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"gateway search failed"}}',
    ].join('\n')
    await expect(
      executeWebSearchQuery('partial', {
        engine: 'magpie',
        baseURL: 'https://gw.example.com',
        fetchImpl: vi.fn<typeof fetch>(
          async () =>
            new Response(errAfterResultSse, {
              status: 200,
              headers: { 'content-type': 'text/event-stream' },
            }),
        ),
      }),
    ).rejects.toThrow('gateway search failed')
  })

  it('覆盖真实 JSON-RPC error、isError=true、空结果、auto 回退、密钥脱敏、超大标题截断与来源 URL SSRF 过滤', async () => {
    // 1) 真实 JSON-RPC error 对象 + 密钥脱敏
    await expect(
      executeWebSearchQuery('q', {
        engine: 'magpie',
        apiKey: 'mpk-leak-test-key',
        baseURL: 'https://gw.example.com',
        fetchImpl: vi.fn<typeof fetch>(
          async () =>
            new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                error: { code: -32603, message: 'upstream rejected mpk-leak-test-key' },
              }),
              { status: 200 },
            ),
        ),
      }),
    ).rejects.toThrow(/\[REDACTED\]/)

    // 2) HTTP 401 回显密钥 -> handleWebSearch 返回 502 且彻底脱敏
    const res502 = await handleWebSearch(request({ queries: ['q'] }), {
      engine: 'magpie',
      apiKey: 'mpk-leak-test-key',
      baseURL: 'https://gw.example.com',
      fetchImpl: vi.fn<typeof fetch>(
        async () => new Response('unauthorized Bearer mpk-leak-test-key', { status: 401 }),
      ),
    })
    expect(res502.status).toBe(502)
    const body502 = (await res502.json()) as { error: string }
    expect(body502.error).not.toContain('mpk-leak-test-key')
    expect(body502.error).toContain('[REDACTED]')

    // 3) result.isError: true 与 result.content: [] 空结果
    await expect(
      executeWebSearchQuery('q', {
        engine: 'magpie',
        fetchImpl: vi.fn<typeof fetch>(
          async () =>
            new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                result: { isError: true, content: [{ type: 'text', text: 'tool crashed' }] },
              }),
              { status: 200 },
            ),
        ),
      }),
    ).rejects.toThrow('tool crashed')

    await expect(
      executeWebSearchQuery('q', {
        engine: 'magpie',
        fetchImpl: vi.fn<typeof fetch>(
          async () =>
            new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [] } }), {
              status: 200,
            }),
        ),
      }),
    ).rejects.toThrow('没有返回结果')

    // 4) engine: 'auto' + primaryEngine: 'magpie' 失败后回退至免密钥链（baidu）
    const fallbackHosts: string[] = []
    const autoFallback = await executeWebSearchQuery('画布设计', {
      engine: 'auto',
      primaryEngine: 'magpie',
      baseURL: 'http://127.0.0.1:3425/v1',
      fetchImpl: vi.fn<typeof fetch>(async (input) => {
        const host = new URL(String(input)).hostname
        fallbackHosts.push(host)
        if (host === '127.0.0.1') {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'magpie down' } }),
            { status: 200 },
          )
        }
        if (host === 'www.baidu.com') {
          return new Response(
            `<div id="content_left"><div class="c-container" mu="https://example.org/canvas"><h3><a href="https://example.org/canvas">画布设计指南</a></h3><div class="content-right">画布设计最佳实践</div></div></div>`,
            { status: 200 },
          )
        }
        return new Response('', { status: 503 })
      }),
    })
    expect(autoFallback.provider).toBe('baidu')
    expect(fallbackHosts).toEqual(['127.0.0.1', 'mcp.exa.ai', 'www.baidu.com'])

    // 5) parseMagpieSearchText 截断超长标题且丢弃内网/元数据/带凭据来源 URL
    const longTitle = 'T'.repeat(2_000)
    const parsed = parseMagpieSearchText(
      [
        `1. ${longTitle} — https://example.org/safe`,
        'body',
        '2. Meta — http://metadata.google.internal/latest/meta-data',
        '3. Loopback — http://127.0.0.1:3425/admin',
        '4. Creds — https://user:pw@example.com/secret',
      ].join('\n'),
    )
    expect(parsed).toHaveLength(1)
    expect(parsed[0]?.url).toBe('https://example.org/safe')
    expect((parsed[0]?.title ?? '').length).toBeLessThanOrEqual(300)
  })
})

afterEach(() => {
  vi.useRealTimers()
})
