import { describe, expect, it } from 'vitest'
import { SqliteDatabaseManager } from '../db/database.js'
import { LlmCacheRepository } from '../db/repositories.js'
import {
  LlmCacheCoordinator,
  ProviderProxyController,
  handleProviderProxy,
  isCacheablePayload,
  type ProviderFetch,
} from '../provider-proxy.js'

function fakeFetch(calls: Array<{ url: string; init: RequestInit }>): ProviderFetch {
  return async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response('data: ok\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  }
}

describe('provider proxy', () => {
  it('OpenAI 请求注入 server key 并转发到原生路径', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const request = new Request('http://localhost/api/openai/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer browser-leak' },
      body: JSON.stringify({ model: 'gpt-test', stream: true }),
    })

    const response = await handleProviderProxy(request, {
      openaiKey: 'server-openai-key',
      fetchImpl: fakeFetch(calls),
    })

    expect(response.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/chat/completions')
    const headers = new Headers(calls[0]?.init.headers)
    expect(headers.get('authorization')).toBe('Bearer server-openai-key')
    expect(headers.get('authorization')).not.toBe('Bearer browser-leak')
  })

  it('Anthropic 请求注入 x-api-key', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const request = new Request('http://localhost/api/anthropic/messages', {
      method: 'POST',
      body: JSON.stringify({ model: 'claude-test', stream: true }),
    })

    await handleProviderProxy(request, {
      anthropicKey: 'server-anthropic-key',
      fetchImpl: fakeFetch(calls),
    })

    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(new Headers(calls[0]?.init.headers).get('x-api-key')).toBe('server-anthropic-key')
  })

  it('没有 server key 时返回 401', async () => {
    const response = await handleProviderProxy(
      new Request('http://localhost/api/openai/chat/completions', { method: 'POST' }),
      {},
    )
    expect(response.status).toBe(401)
  })

  it('开启 cacheEnabled 时将成功响应写入 SQLite 并在重复请求时返回 X-Agentic-Cache: HIT', async () => {
    const dbManager = new SqliteDatabaseManager({ dbPath: ':memory:' })
    const llmCache = new LlmCacheRepository(dbManager)
    const calls: Array<{ url: string; init: RequestInit }> = []
    const payload = JSON.stringify({ model: 'deepseek/deepseek-flash', stream: true })

    try {
      const first = await handleProviderProxy(
        new Request('http://localhost/api/openai/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload,
        }),
        {
          openaiKey: 'server-openai-key',
          fetchImpl: fakeFetch(calls),
          llmCache,
          cacheEnabled: true,
        },
      )
      expect(first.status).toBe(200)
      expect(first.headers.get('x-agentic-cache')).toBe('MISS')
      expect(await first.text()).toBe('data: ok\n\n')
      expect(calls).toHaveLength(1)

      const second = await handleProviderProxy(
        new Request('http://localhost/api/openai/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload,
        }),
        {
          openaiKey: 'server-openai-key',
          fetchImpl: fakeFetch(calls),
          llmCache,
          cacheEnabled: true,
        },
      )
      expect(second.status).toBe(200)
      expect(second.headers.get('x-agentic-cache')).toBe('HIT')
      expect(second.headers.get('x-agentic-cache-hits')).toBe('1')
      expect(second.headers.get('x-agentic-upstream-ms')).toBeTruthy()
      expect(await second.text()).toBe('data: ok\n\n')
      // 未再次触发上游 fetch，命中次数为 1
      expect(calls).toHaveLength(1)
      expect(llmCache.getStats()).toEqual({ entryCount: 1, totalHits: 1 })
    } finally {
      dbManager.close()
    }
  })

  it('拦截中途断流或含错误帧的 SSE 响应，避免脏数据污染 SQLite 缓存，且支持运行时动态开关', async () => {
    expect(
      isCacheablePayload(
        'text/event-stream',
        'data: {"choices":[{"delta":{"content":"半截"},"finish_reason":null}]}\n\n',
      ),
    ).toBe(false)
    expect(
      isCacheablePayload(
        'text/event-stream',
        'event: error\ndata: {"type":"error","error":{"message":"overloaded"}}\n\n',
      ),
    ).toBe(false)
    expect(
      isCacheablePayload(
        'text/event-stream',
        'data: {"choices":[{"delta":{"content":"完整"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      ),
    ).toBe(true)

    const dbManager = new SqliteDatabaseManager({ dbPath: ':memory:' })
    const llmCache = new LlmCacheRepository(dbManager)
    let attempt = 0
    let dynamicEnabled = true
    const outcomes: boolean[] = []
    const controller = new ProviderProxyController({
      openaiKey: 'server-openai-key',
      llmCache,
      cacheEnabled: () => dynamicEnabled,
      onCacheOutcome: (hit) => outcomes.push(hit),
      fetchImpl: async () => {
        attempt += 1
        if (attempt === 1) {
          // 第 1 次：上游中途断流（无 finish_reason 也无 [DONE]）
          return new Response(
            'data: {"choices":[{"delta":{"content":"part"},"finish_reason":null}]}\n\n',
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
          )
        }
        // 第 2 次：完整闭合 SSE
        return new Response(
          'data: {"choices":[{"delta":{"content":"full"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        )
      },
    })
    expect(new LlmCacheCoordinator(llmCache)).toBeInstanceOf(LlmCacheCoordinator)

    const makeReq = () =>
      new Request('http://localhost/api/openai/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek/deepseek-flash', stream: true }),
      })

    try {
      const res1 = await controller.handle(makeReq())
      await res1.text()
      // 断流响应不得入库
      expect(llmCache.getStats().entryCount).toBe(0)

      const res2 = await controller.handle(makeReq())
      expect(await res2.text()).toContain('data: [DONE]')
      expect(llmCache.getStats().entryCount).toBe(1)

      const res3 = await controller.handle(makeReq())
      expect(res3.headers.get('x-agentic-cache')).toBe('HIT')
      expect(await res3.text()).toContain('data: [DONE]')
      expect(attempt).toBe(2)

      // 动态关闭缓存后应穿透代理访问上游
      dynamicEnabled = false
      const res4 = await controller.handle(makeReq())
      expect(res4.headers.get('x-agentic-cache')).toBeNull()
      await res4.text()
      expect(attempt).toBe(3)
      expect(outcomes).toEqual([false, false, true])
    } finally {
      dbManager.close()
    }
  })
})
