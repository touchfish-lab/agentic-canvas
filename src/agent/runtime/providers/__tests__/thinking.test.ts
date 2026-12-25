/**
 * 模型思考强度（thinkingEffort）参数注入与推理流事件解析单元测试。
 * 参照 adapters.test.ts 仅注入 HTTP 传输层 ProviderTransport。
 */

import { describe, expect, it } from 'vitest'
import {
  AnthropicAdapter,
  OpenAICompatibleAdapter,
  parseThinkingEffort,
  type ProviderStreamEvent,
  type ProviderStreamRequest,
  type ProviderTransport,
} from '../index'

function sseResponse(lines: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line))
      }
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

async function collectEvents(
  stream: AsyncIterable<ProviderStreamEvent>,
): Promise<ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = []
  for await (const event of stream) {
    events.push(event)
  }
  return events
}

const BASE_REQUEST: ProviderStreamRequest = {
  model: 'test-reasoning-model',
  messages: [{ role: 'user', content: '规划架构图' }],
  tools: [],
}

describe('thinkingEffort 参数透传与 thinking-delta 解析', () => {
  it('OpenAICompatibleAdapter 注入 reasoning_effort 并解析 reasoning_content 与 reasoning 分片', async () => {
    const captured: { body?: Record<string, unknown> } = {}
    const transport: ProviderTransport = async (_url, init) => {
      captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"分析输入需求"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning":"推导三层模块"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"已完成规划"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ])
    }

    const adapter = new OpenAICompatibleAdapter({ fetchImpl: transport })
    const events = await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'high' }))

    expect(captured.body?.reasoning_effort).toBe('high')
    expect(events).toEqual([
      { kind: 'thinking-delta', text: '分析输入需求' },
      { kind: 'thinking-delta', text: '推导三层模块' },
      { kind: 'text-delta', text: '已完成规划' },
      { kind: 'done' },
    ])
  })

  it('OpenAICompatibleAdapter 在 none 档位省略 reasoning_effort，在 max 档位透传 max', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const transport: ProviderTransport = async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"直接回复"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ])
    }

    const adapter = new OpenAICompatibleAdapter({ fetchImpl: transport })
    await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'none' }))
    await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'max' }))

    expect(bodies[0]).toBeDefined()
    expect('reasoning_effort' in bodies[0]!).toBe(false)
    expect(bodies[1]?.reasoning_effort).toBe('max')
  })

  it('parseThinkingEffort 支持标准档位并兼容旧持久化值', () => {
    expect(parseThinkingEffort('none')).toBe('none')
    expect(parseThinkingEffort('low')).toBe('low')
    expect(parseThinkingEffort('high')).toBe('high')
    expect(parseThinkingEffort('max')).toBe('max')
    expect(parseThinkingEffort('off')).toBe('none')
    expect(parseThinkingEffort('medium')).toBe('high')
    expect(parseThinkingEffort('unknown')).toBeUndefined()
  })

  it.each([
    ['low', 2048],
    ['high', 16384],
    ['max', 32768],
  ] as const)(
    'AnthropicAdapter 在 %s 档位注入 budget_tokens=%d、抬升 max_tokens 并解析 thinking_delta',
    async (effort, expectedBudget) => {
      const captured: { body?: Record<string, unknown> } = {}
      const transport: ProviderTransport = async (_url, init) => {
        captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
        return sseResponse([
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"评估布局边界"}}\n\n',
          'data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"开始创建节点"}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ])
      }

      const adapter = new AnthropicAdapter({ fetchImpl: transport, maxTokens: 1024 })
      const events = await collectEvents(
        adapter.stream({ ...BASE_REQUEST, thinkingEffort: effort }),
      )

      expect(captured.body?.thinking).toEqual({ type: 'enabled', budget_tokens: expectedBudget })
      expect(Number(captured.body?.max_tokens)).toBeGreaterThanOrEqual(expectedBudget + 2048)
      expect(events).toEqual([
        { kind: 'thinking-delta', text: '评估布局边界' },
        { kind: 'text-delta', text: '开始创建节点' },
        { kind: 'done' },
      ])
    },
  )

  it('AnthropicAdapter 在 none 档位省略 thinking 并维持原 max_tokens', async () => {
    const captured: { body?: Record<string, unknown> } = {}
    const transport: ProviderTransport = async (_url, init) => {
      captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
      return sseResponse([
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"完成"}}\n\n',
        'data: {"type":"message_stop"}\n\n',
      ])
    }

    const adapter = new AnthropicAdapter({ fetchImpl: transport, maxTokens: 3000 })
    await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'none' }))

    expect(captured.body?.max_tokens).toBe(3000)
    expect('thinking' in captured.body!).toBe(false)
  })

  it('已知不支持思考参数的常规对话模型自动跳过 reasoning_effort / thinking', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const openai = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })
    await collectEvents(
      openai.stream({ ...BASE_REQUEST, model: 'deepseek-chat', thinkingEffort: 'high' }),
    )
    expect('reasoning_effort' in bodies[0]!).toBe(false)

    const anthropic = new AnthropicAdapter({
      maxTokens: 2048,
      fetchImpl: async (_url, init) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return sseResponse([
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ])
      },
    })
    await collectEvents(
      anthropic.stream({
        ...BASE_REQUEST,
        model: 'claude-3-5-sonnet-20241022',
        thinkingEffort: 'high',
      }),
    )
    expect('thinking' in bodies[1]!).toBe(false)
    expect(bodies[1]?.max_tokens).toBe(2048)
  })

  it('OpenAI 兼容自定义模型返回 HTTP 400 拒绝 reasoning_effort 时自动剥离并重试成功', async () => {
    const bodies: Array<Record<string, unknown>> = []
    let attempt = 0
    const adapter = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        attempt += 1
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              error: { message: 'Unrecognized request argument supplied: reasoning_effort' },
            }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          )
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"降级成功"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })

    const events = await collectEvents(
      adapter.stream({ ...BASE_REQUEST, model: 'custom-vllm-model', thinkingEffort: 'high' }),
    )
    expect(attempt).toBe(2)
    expect(bodies[0]?.reasoning_effort).toBe('high')
    expect('reasoning_effort' in bodies[1]!).toBe(false)
    expect(events).toEqual([{ kind: 'text-delta', text: '降级成功' }, { kind: 'done' }])
  })

  it('Anthropic 多步工具调用保留 signature_delta 并在下一步 assistant 首部附上完整 thinking 块', async () => {
    const sentBodies: Array<Record<string, unknown>> = []
    let turn = 0
    const adapter = new AnthropicAdapter({
      fetchImpl: async (_url, init) => {
        turn += 1
        sentBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        if (turn === 1) {
          return sseResponse([
            'data: {"type":"content_block_start","index":0,"delta":{},"content_block":{"type":"thinking","thinking":""}}\n\n',
            'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先查元素位置"}}\n\n',
            'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_abc123"}}\n\n',
            'data: {"type":"content_block_stop","index":0}\n\n',
            'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"call_t1","name":"search_elements"}}\n\n',
            'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"网关\\"}"}}\n\n',
            'data: {"type":"content_block_stop","index":1}\n\n',
            'data: {"type":"message_stop"}\n\n',
          ])
        }
        return sseResponse([
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"已找到"}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ])
      },
    })

    const firstEvents = await collectEvents(
      adapter.stream({
        ...BASE_REQUEST,
        model: 'claude-3-7-sonnet-20250219',
        thinkingEffort: 'low',
      }),
    )
    expect(firstEvents).toEqual([
      { kind: 'thinking-delta', text: '先查元素位置' },
      {
        kind: 'tool-call-args-delta',
        callId: 'call_t1',
        toolName: 'search_elements',
        delta: '{"query":"网关"}',
        partialJson: '{"query":"网关"}',
      },
      {
        kind: 'tool-call',
        call: { callId: 'call_t1', toolName: 'search_elements', input: { query: '网关' } },
      },
      {
        kind: 'thinking-meta',
        toolCallIds: ['call_t1'],
        signature: 'sig_abc123',
        thinkingBlocks: [{ type: 'thinking', thinking: '先查元素位置', signature: 'sig_abc123' }],
      },
      { kind: 'done' },
    ])

    await collectEvents(
      adapter.stream({
        model: 'claude-3-7-sonnet-20250219',
        thinkingEffort: 'low',
        tools: [],
        messages: [
          { role: 'user', content: '规划架构图' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { callId: 'call_t1', toolName: 'search_elements', input: { query: '网关' } },
            ],
          },
          { role: 'tool', toolCallId: 'call_t1', content: '[]' },
        ],
      }),
    )

    const secondMessages = sentBodies[1]?.messages as Array<{ role: string; content: unknown[] }>
    const assistantMsg = secondMessages.find((item) => item.role === 'assistant')
    expect(assistantMsg?.content[0]).toEqual({
      type: 'thinking',
      thinking: '先查元素位置',
      signature: 'sig_abc123',
    })
  })

  it('DeepSeek Reasoner 多步工具调用在后续 assistant 消息回传 reasoning_content', async () => {
    const sentBodies: Array<Record<string, unknown>> = []
    let turn = 0
    const adapter = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        turn += 1
        sentBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        if (turn === 1) {
          return sseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"梳理模块依赖"}}]}\n\n',
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"ds_call_1","function":{"name":"search_elements","arguments":"{\\"query\\":\\"节点\\"}"}}]}}]}\n\n',
            'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
            'data: [DONE]\n\n',
          ])
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"整理完成"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })

    await collectEvents(
      adapter.stream({
        ...BASE_REQUEST,
        model: 'deepseek-reasoner',
        thinkingEffort: 'high',
      }),
    )

    await collectEvents(
      adapter.stream({
        model: 'deepseek-reasoner',
        thinkingEffort: 'high',
        tools: [],
        messages: [
          { role: 'user', content: '规划架构图' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { callId: 'ds_call_1', toolName: 'search_elements', input: { query: '节点' } },
            ],
          },
          { role: 'tool', toolCallId: 'ds_call_1', content: '[]' },
        ],
      }),
    )

    const secondMessages = sentBodies[1]?.messages as Array<Record<string, unknown>>
    const assistantMsg = secondMessages.find((item) => item.role === 'assistant')
    expect(assistantMsg?.reasoning_content).toBe('梳理模块依赖')
  })

  it('适配器实例重建后通过历史 reasoningContent 与 thinkingBlocks 恢复 DeepSeek 与 Anthropic 思考块', async () => {
    const deepseekBodies: Array<Record<string, unknown>> = []
    const freshOpenAI = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        deepseekBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"继续完成"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })
    await collectEvents(
      freshOpenAI.stream({
        model: 'deepseek-reasoner',
        thinkingEffort: 'high',
        tools: [],
        messages: [
          { role: 'user', content: '规划架构图' },
          {
            role: 'assistant',
            content: '',
            reasoningContent: '持久化的推理思路',
            toolCalls: [
              { callId: 'persisted_ds_1', toolName: 'search_elements', input: { query: '节点' } },
            ],
          },
          { role: 'tool', toolCallId: 'persisted_ds_1', content: '[]' },
        ],
      }),
    )
    const dsMessages = deepseekBodies[0]?.messages as Array<Record<string, unknown>>
    expect(dsMessages.find((m) => m.role === 'assistant')?.reasoning_content).toBe(
      '持久化的推理思路',
    )

    const anthropicBodies: Array<Record<string, unknown>> = []
    const freshAnthropic = new AnthropicAdapter({
      fetchImpl: async (_url, init) => {
        anthropicBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        return sseResponse([
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"继续"}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ])
      },
    })
    await collectEvents(
      freshAnthropic.stream({
        model: 'claude-3-7-sonnet-20250219',
        thinkingEffort: 'low',
        tools: [],
        messages: [
          { role: 'user', content: '规划架构图' },
          {
            role: 'assistant',
            content: '',
            thinkingBlocks: [
              { type: 'thinking', thinking: '持久化思考', signature: 'sig_persisted' },
              { type: 'redacted_thinking', data: 'enc_blob' },
            ],
            toolCalls: [
              { callId: 'persisted_cl_1', toolName: 'search_elements', input: { query: '网关' } },
            ],
          },
          { role: 'tool', toolCallId: 'persisted_cl_1', content: '[]' },
        ],
      }),
    )
    const clMessages = anthropicBodies[0]?.messages as Array<{ role: string; content: unknown[] }>
    const clAssistant = clMessages.find((m) => m.role === 'assistant')
    expect(clAssistant?.content.slice(0, 2)).toEqual([
      { type: 'thinking', thinking: '持久化思考', signature: 'sig_persisted' },
      { type: 'redacted_thinking', data: 'enc_blob' },
    ])
  })

  it('DeepSeek V4.1 (deepseek-flash) 开启思考注入 thinking 与 reasoning_effort，关闭时省略，多步工具调用回传 reasoning_content', async () => {
    const sentBodies: Array<Record<string, unknown>> = []
    let turn = 0
    const adapter = new OpenAICompatibleAdapter({
      fetchImpl: async (_url, init) => {
        turn += 1
        sentBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
        if (turn === 1) {
          return sseResponse([
            'data: {"choices":[{"delta":{"content":"非思考响应"},"finish_reason":"stop"}]}\n\n',
            'data: [DONE]\n\n',
          ])
        }
        if (turn === 2) {
          return sseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"先检查画布节点"}}]}\n\n',
            'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"ds_v4_call_1","function":{"name":"search_elements","arguments":"{\\"query\\":\\"订单\\"}"}}]}}]}\n\n',
            'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
            'data: [DONE]\n\n',
          ])
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"已完成架构更新"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ])
      },
    })

    // 1. thinkingEffort='none' 省略 thinking 和 reasoning_effort
    await collectEvents(
      adapter.stream({
        ...BASE_REQUEST,
        model: 'deepseek-flash',
        thinkingEffort: 'none',
      }),
    )
    expect('thinking' in sentBodies[0]!).toBe(false)
    expect('reasoning_effort' in sentBodies[0]!).toBe(false)

    // 2. thinkingEffort='high' 同时注入 thinking 与 reasoning_effort
    await collectEvents(
      adapter.stream({
        ...BASE_REQUEST,
        model: 'deepseek-flash',
        thinkingEffort: 'high',
      }),
    )
    expect(sentBodies[1]?.thinking).toEqual({ type: 'enabled' })
    expect(sentBodies[1]?.reasoning_effort).toBe('high')

    // 3. 多步工具调用后续轮次自动在 assistant 消息回传 reasoning_content
    await collectEvents(
      adapter.stream({
        model: 'deepseek-flash',
        thinkingEffort: 'high',
        tools: [],
        messages: [
          { role: 'user', content: '规划架构图' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { callId: 'ds_v4_call_1', toolName: 'search_elements', input: { query: '订单' } },
            ],
          },
          { role: 'tool', toolCallId: 'ds_v4_call_1', content: '[]' },
        ],
      }),
    )
    const thirdMessages = sentBodies[2]?.messages as Array<Record<string, unknown>>
    const assistantMsg = thirdMessages.find((item) => item.role === 'assistant')
    expect(assistantMsg?.reasoning_content).toBe('先检查画布节点')
  })
})
