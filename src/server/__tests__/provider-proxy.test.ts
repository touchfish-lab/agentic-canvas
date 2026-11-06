import { describe, expect, it } from 'vitest'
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
})
