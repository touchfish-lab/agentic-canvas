import { describe, expect, it } from 'vitest'
import { SqliteDatabaseManager } from '../db/database.js'
import { LlmCacheRepository } from '../db/repositories.js'
import { handleProviderProxy, type ProviderFetch } from '../provider-proxy.js'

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

  it('转发上游前规范 accept-encoding 为 identity 并剔除本地 hop-by-hop 请求头', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const request = new Request('http://localhost:5173/api/openai/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept-encoding': 'gzip, deflate, br, zstd',
        host: 'localhost:5173',
        connection: 'keep-alive',
        'content-length': '42',
      },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    })

    const response = await handleProviderProxy(request, {
      openaiKey: 'server-deepseek-key',
      openaiBaseURL: 'https://api.deepseek.com',
      fetchImpl: fakeFetch(calls),
    })

    expect(response.status).toBe(200)
    expect(calls[0]?.url).toBe('https://api.deepseek.com/chat/completions')
    const forwardedHeaders = new Headers(calls[0]?.init.headers)
    expect(forwardedHeaders.get('accept-encoding')).toBe('identity')
    expect(forwardedHeaders.has('host')).toBe(false)
    expect(forwardedHeaders.has('connection')).toBe(false)
    expect(forwardedHeaders.has('content-length')).toBe(false)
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
      expect(await second.text()).toBe('data: ok\n\n')
      // 未再次触发上游 fetch，命中次数为 1
      expect(calls).toHaveLength(1)
      expect(llmCache.getStats()).toEqual({ entryCount: 1, totalHits: 1 })
    } finally {
      dbManager.close()
    }
  })
})
