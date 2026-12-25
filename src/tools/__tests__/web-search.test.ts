import { describe, expect, it, vi } from 'vitest'
import { createBuiltinToolRegistry } from '../builtin'
import { createMemoryStore } from '../memory-store'
import { createTempIdScope } from '../temp-id'
import type { ToolExecutionContext } from '../registry'

function setup(): ToolExecutionContext {
  return {
    actorId: 'agent-test',
    episode: 'ep-search',
    store: createMemoryStore(),
    tempIds: createTempIdScope(() => 'id'),
  }
}

describe('web_search 工具', () => {
  it('返回摘要与来源, 不产生画布事务', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              answer: '产品价格约 500 元',
              sources: [{ url: 'https://example.com/product', title: '产品页' }],
              images: [
                {
                  url: 'https://cdn.example.com/product.webp',
                  sourceUrl: 'https://example.com/product',
                  alt: '产品图',
                },
              ],
              truncated: false,
            }),
            { status: 200 },
          ),
      ),
    )
    const registry = createBuiltinToolRegistry()
    const result = await registry.execute(
      { callId: 'search-1', toolName: 'web_search', input: { queries: ['价格'] } },
      setup(),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.transaction).toBeUndefined()
    expect(result.affectedIds).toEqual([])
    expect(result.summary).toContain('产品价格约 500 元')
    expect(result.summary).toContain('https://example.com/product')
    expect(result.output).toMatchObject({
      sources: [{ url: 'https://example.com/product' }],
      images: [{ url: 'https://cdn.example.com/product.webp' }],
    })
    expect(result.summary).toContain('https://cdn.example.com/product.webp')
    vi.unstubAllGlobals()
  })

  it('上游错误返回 execution_failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'no key' }), { status: 401 })),
    )
    const result = await createBuiltinToolRegistry().execute(
      { callId: 'search-2', toolName: 'web_search', input: { queries: ['x'] } },
      setup(),
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('execution_failed')
    vi.unstubAllGlobals()
  })

  it('向 fetch 透传 ctx.signal 并在已中止时直接返回 execution_failed', async () => {
    const controller = new AbortController()
    let capturedSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Response(
          JSON.stringify({ answer: 'ok', sources: [], images: [], truncated: false }),
          { status: 200 },
        )
      }),
    )
    const registry = createBuiltinToolRegistry()
    const ok = await registry.execute(
      { callId: 'search-sig-1', toolName: 'web_search', input: { queries: ['sig-query'] } },
      { ...setup(), signal: controller.signal },
    )
    expect(ok.ok).toBe(true)
    expect(capturedSignal).toBe(controller.signal)

    controller.abort()
    const aborted = await registry.execute(
      { callId: 'search-sig-2', toolName: 'web_search', input: { queries: ['sig-query-2'] } },
      { ...setup(), signal: controller.signal },
    )
    expect(aborted.ok).toBe(false)
    if (!aborted.ok) expect(aborted.code).toBe('execution_failed')
    vi.unstubAllGlobals()
  })
})
