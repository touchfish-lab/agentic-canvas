/**
 * provider 层对服务端错误体的解析(issue #165):
 * HTTP 失败保留状态码与原始响应体,message 是可读文案;连接类失败在 Runtime 出口编排成可读文案。
 */

import { describe, expect, it } from 'vitest'
import { parseProviderFailureMessage, providerHttpFailure } from '../../providerErrors'
import { ProviderRequestError } from '../errors'
import { AnthropicAdapter } from '../anthropic'
import { OpenAICompatibleAdapter } from '../openai'
import { ProviderRuntime } from '../runtime'
import { planStep } from '../../step-planner'
import type { ProviderAdapter, ProviderStreamRequest } from '../types'

function errorResponse(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } })
}

async function captureError(run: () => Promise<unknown>): Promise<ProviderRequestError> {
  try {
    await run()
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderRequestError)
    return error as ProviderRequestError
  }
  throw new Error('预期 adapter 抛出 ProviderRequestError')
}

const BASE_REQUEST: ProviderStreamRequest = {
  model: 'test-model',
  messages: [{ role: 'user', content: '你好' }],
  tools: [],
}

async function drain(stream: AsyncIterable<unknown>): Promise<void> {
  for await (const _event of stream) {
    void _event
  }
}

describe('OpenAI-compatible adapter', () => {
  it('同源代理的 401 + 中文说明:状态码与响应体保留,服务端说明原样进入 message', async () => {
    const adapter = new OpenAICompatibleAdapter({
      baseURL: '/api/openai',
      fetchImpl: async () => errorResponse(401, '{"error":"OPENAI_API_KEY 未配置"}'),
    })
    const error = await captureError(() => drain(adapter.stream(BASE_REQUEST)))

    expect(error.status).toBe(401)
    expect(error.body).toBe('{"error":"OPENAI_API_KEY 未配置"}')
    expect(error.message).not.toContain('OpenAI-compatible 请求失败')
    expect(error.message).toContain('API Key 未配置或无效，请到设置 → 连接大模型供应商填写')
    expect(error.message).toContain('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置')
    expect(parseProviderFailureMessage(error.message)).toMatchObject({
      kind: 'auth',
      status: 401,
      detail: 'OPENAI_API_KEY 未配置',
    })
  })

  it.each([
    [
      404,
      '{"error":{"message":"The model `x` does not exist","code":"model_not_found"}}',
      'not_found',
      '模型不存在',
    ],
    [
      429,
      '{"error":{"message":"Rate limit reached","type":"rate_limit_error"}}',
      'rate_limited',
      '请求过于频繁',
    ],
    [500, '{"error":{"message":"internal server error"}}', 'server', '暂时不可用'],
    [403, '{"error":"无权访问该模型"}', 'auth', 'API Key 未配置或无效'],
  ] as const)('HTTP %s 映射为可读文案', async (status, body, kind, headlineFragment) => {
    const adapter = new OpenAICompatibleAdapter({
      baseURL: '/api/openai',
      fetchImpl: async () => errorResponse(status, body),
    })
    const error = await captureError(() => drain(adapter.stream(BASE_REQUEST)))
    expect(error.status).toBe(status)
    expect(error.body).toBe(body)
    expect(error.message).toContain(headlineFragment)
    expect(error.message).toContain(`服务端返回（HTTP ${status}）：`)
    expect(parseProviderFailureMessage(error.message)).toMatchObject({ kind, status })
  })

  it('去掉 reasoning_effort 重试后仍失败时,报的是第二次响应的状态码与说明', async () => {
    let attempt = 0
    const adapter = new OpenAICompatibleAdapter({
      baseURL: '/api/openai',
      fetchImpl: async () => {
        attempt += 1
        return attempt === 1
          ? errorResponse(
              400,
              '{"error":{"message":"Unrecognized request argument supplied: reasoning_effort"}}',
            )
          : errorResponse(401, '{"error":"OPENAI_API_KEY 未配置"}')
      },
    })
    const error = await captureError(() =>
      drain(adapter.stream({ ...BASE_REQUEST, model: 'custom-gateway', thinkingEffort: 'medium' })),
    )
    expect(attempt).toBe(2)
    expect(error.status).toBe(401)
    expect(error.message).toContain('OPENAI_API_KEY 未配置')
  })
})

describe('Anthropic adapter', () => {
  it('401 + 嵌套 error.message:状态码、响应体与说明都保留', async () => {
    const adapter = new AnthropicAdapter({
      baseURL: '/api/anthropic',
      fetchImpl: async () =>
        errorResponse(
          401,
          '{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}',
        ),
    })
    const error = await captureError(() =>
      drain(adapter.stream({ ...BASE_REQUEST, model: 'claude-test' })),
    )

    expect(error.status).toBe(401)
    expect(error.message).not.toContain('Anthropic 请求失败')
    expect(error.message).toContain('API Key 未配置或无效，请到设置 → 连接大模型供应商填写')
    expect(error.message).toContain('服务端返回（HTTP 401）：invalid x-api-key')
    expect(parseProviderFailureMessage(error.message)).toMatchObject({
      kind: 'auth',
      status: 401,
      detail: 'invalid x-api-key',
    })
  })

  it('流在 message_stop 之前中断:按连接中断归类', async () => {
    const adapter = new AnthropicAdapter({
      baseURL: '/api/anthropic',
      fetchImpl: async () =>
        new Response(
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"半截"}}\n\n',
          {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          },
        ),
    })
    const error = await captureError(() =>
      drain(adapter.stream({ ...BASE_REQUEST, model: 'claude-test' })),
    )
    expect(error.message).toContain('message_stop')
    expect(parseProviderFailureMessage(error.message)).toMatchObject({
      kind: 'interrupted',
      status: null,
    })
  })
})

describe('ProviderRuntime 错误事件', () => {
  function registry() {
    return {
      list: () => [],
      execute: async () => {
        throw new Error('不应由 provider 执行工具')
      },
      dryRun: async () => {
        throw new Error('不应由 provider dry-run')
      },
    }
  }

  /** 一上来就抛出指定错误的 adapter */
  function failingAdapter(error: unknown): ProviderAdapter {
    return {
      id: 'openai-compatible',
      // eslint-disable-next-line require-yield
      async *stream() {
        throw error
      },
    }
  }

  type ErrorEvent = { kind: string; error?: { code: string; message: string; retryable: boolean } }

  /** 取出事件流里的 error 事件载荷,没有则让用例直接失败 */
  function errorOf(events: readonly ErrorEvent[]): {
    code: string
    message: string
    retryable: boolean
  } {
    const error = events.find((event) => event.kind === 'error')?.error
    if (error === undefined) throw new Error('预期事件流里出现 error 事件')
    return error
  }

  it.each([
    ['step 模式', false],
    ['整轮模式', true],
  ] as const)('%s:连接类错误编排成网络失败文案,可重试标记保持不变', async (_label, wholeTurn) => {
    const runtime = new ProviderRuntime(
      failingAdapter(new TypeError('Failed to fetch')),
      'test-model',
      registry(),
    )
    const events: ErrorEvent[] = []
    if (wholeTurn) {
      for await (const event of runtime.converse({ message: '你好' })) events.push(event)
    } else {
      runtime.beginTurn({ message: '你好' })
      await runtime.prepareStep(planStep)
      for await (const event of runtime.streamStep()) events.push(event)
    }

    const error = errorOf(events)
    expect(error).toMatchObject({ code: 'provider_error', retryable: true })
    expect(error.message).toContain('无法连接到大模型服务')
    expect(error.message).toContain('建议：检查网络连接后点「重试」')
    expect(error.message).toContain('连接失败：Failed to fetch')
  })

  it('HTTP 失败的 message 透传给错误事件,不再包成「请求失败: HTTP 401」', async () => {
    const runtime = new ProviderRuntime(
      failingAdapter(providerHttpFailure(401, '{"error":"OPENAI_API_KEY 未配置"}')),
      'test-model',
      registry(),
    )
    const events: ErrorEvent[] = []
    for await (const event of runtime.converse({ message: '你好' })) events.push(event)

    const error = errorOf(events)
    expect(error.code).toBe('provider_error')
    expect(error.retryable).toBe(true)
    expect(error.message).toContain('API Key 未配置或无效，请到设置 → 连接大模型供应商填写')
    expect(error.message).toContain('服务端返回（HTTP 401）：OPENAI_API_KEY 未配置')
  })
})
