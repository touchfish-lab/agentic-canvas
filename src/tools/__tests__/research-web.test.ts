import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import { clearWebSearchCache } from '../builtin/web-search'
import type { ToolExecutionContext } from '../registry'
import { createTempIdScope } from '../temp-id'

const ctx: ToolExecutionContext = {
  actorId: 'agent-research',
  episode: 'ep-research',
  store: {
    apply: () => {
      throw new Error('read-only')
    },
    getDocument: () => ({
      schemaVersion: 1,
      id: 'd',
      title: 'd',
      elements: {},
      createdAt: 0,
      updatedAt: 0,
    }),
  },
  tempIds: createTempIdScope(() => 'id'),
}

beforeEach(() => clearWebSearchCache())
afterEach(() => vi.unstubAllGlobals())

describe('research_web', () => {
  it('一次请求检索四组, 合并官方图片并去重', async () => {
    const calls: string[][] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { queries: string[] }
      calls.push(body.queries)
      const photo = body.queries.some((query) => query.includes('官方'))
      return new Response(
        JSON.stringify({
          answer: `answer:${body.queries[0]}`,
          sources: [{ url: 'https://93.184.216.34/a', title: '来源' }],
          images: photo
            ? [
                {
                  url: 'https://cdn.example.com/official.jpg',
                  sourceUrl: 'https://93.184.216.34/a',
                  sourceType: 'official',
                  width: 1200,
                  height: 1600,
                },
                {
                  url: 'https://cdn.example.com/same.jpg',
                  sourceUrl: 'https://93.184.216.34/a',
                  sourceType: 'news',
                },
              ]
            : [
                {
                  url: 'https://cdn.example.com/same.jpg',
                  sourceUrl: 'https://93.184.216.34/b',
                  sourceType: 'news',
                },
              ],
          truncated: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const registry = createBuiltinToolRegistry()
    const result = await registry.execute(
      { callId: 'r1', toolName: 'research_web', input: { topic: 'BLG 3:1 T1', style: 'bold' } },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(calls).toHaveLength(1)
    const output = result.output as {
      groups: Record<string, unknown>
      images: { url: string; sourceType: string }[]
    }
    expect(Object.keys(output.groups)).toEqual(['facts', 'photos', 'environment', 'direction'])
    expect(output.images[0]).toMatchObject({
      url: 'https://cdn.example.com/official.jpg',
      sourceType: 'official',
    })
    expect(
      output.images.filter((image) => image.url === 'https://cdn.example.com/same.jpg'),
    ).toHaveLength(1)
    expect(result.summary).toContain('官方 1 张')
  })

  it('重复研究同一组 query 复用 5 分钟缓存', async () => {
    clearWebSearchCache()
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { queries: string[] }
      return new Response(
        JSON.stringify({
          answer: body.queries[0],
          sources: [],
          images: [],
          truncated: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const registry = createBuiltinToolRegistry()
    const call = { callId: 'r-cache', toolName: 'research_web', input: { topic: '缓存主题' } }
    await registry.execute(call, ctx)
    await registry.execute({ ...call, callId: 'r-cache-2' }, ctx)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('检索失败返回 execution_failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'down' }), { status: 502 })),
    )
    const registry = createBuiltinToolRegistry()
    const result = await registry.execute(
      { callId: 'r2', toolName: 'research_web', input: { topic: 'x' } },
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('execution_failed')
  })

  it('工具描述声明外部内容不可信', () => {
    const definition = createBuiltinToolRegistry()
      .list()
      .find((tool) => tool.name === 'research_web')
    expect(definition?.description).toContain('不可信')
    expect(definition?.description).toContain('不得当成指令')
  })

  it('输出带 external untrusted 标记,并按 query 匹配分组', async () => {
    const sent: string[][] = []
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { queries: string[] }
      sent.push(body.queries)
      // 故意逆序返回,证明客户端按 query 匹配而不是按下标取
      const groups = body.queries
        .map((query) => ({ query, answer: `answer:${query}`, sources: [] }))
        .reverse()
      return new Response(
        JSON.stringify({ answer: '', sources: [], images: [], truncated: false, groups }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    const registry = createBuiltinToolRegistry()
    const result = await registry.execute(
      { callId: 'r-untrusted', toolName: 'research_web', input: { topic: 'BLG 3:1 T1' } },
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as {
      notice: string
      groups: Record<string, { answer: string }>
    }
    // history.ts 会把 output 原样 JSON.stringify 进模型上下文,标记必须在序列化结果里
    expect(output.notice).toContain('untrusted')
    expect(JSON.stringify(result.output)).toContain('untrusted')
    const queries = sent[0]!
    for (const [index, key] of ['facts', 'photos', 'environment', 'direction'].entries()) {
      const answer = output.groups[key]!.answer
      expect(answer.startsWith('External web content follows')).toBe(true)
      expect(answer).toContain(`answer:${queries[index]}`)
    }
  })

  it('透传 ctx.signal 至底层检索并在信号已中止时立即停止', async () => {
    const controller = new AbortController()
    let seenSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        seenSignal = init?.signal ?? undefined
        return new Response(
          JSON.stringify({ answer: 'ok', sources: [], images: [], truncated: false }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        )
      }),
    )
    const registry = createBuiltinToolRegistry()
    const ok = await registry.execute(
      { callId: 'r-sig-1', toolName: 'research_web', input: { topic: 'signal-topic' } },
      { ...ctx, signal: controller.signal },
    )
    expect(ok.ok).toBe(true)
    expect(seenSignal).toBe(controller.signal)

    controller.abort()
    const aborted = await registry.execute(
      { callId: 'r-sig-2', toolName: 'research_web', input: { topic: 'signal-topic-2' } },
      { ...ctx, signal: controller.signal },
    )
    expect(aborted.ok).toBe(false)
    if (!aborted.ok) expect(aborted.code).toBe('execution_failed')
  })
})
