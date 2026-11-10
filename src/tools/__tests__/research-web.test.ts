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
  it('四组查询分别检索, 合并官方图片并去重', async () => {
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
    expect(calls).toHaveLength(4)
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
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('四组全部失败才返回 execution_failed', async () => {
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
})
