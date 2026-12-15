/** OpenAI-compatible / Anthropic SSE 适配器测试。 */

import { describe, expect, it } from 'vitest'
import { AnthropicAdapter } from '../anthropic'
import { OpenAICompatibleAdapter } from '../openai'
import type { ProviderTransport } from '../types'

async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const events: unknown[] = []
  for await (const event of stream) events.push(event)
  return events
}

function responseFrom(chunks: readonly string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  )
}

const openAITransport: ProviderTransport = async () =>
  responseFrom([
    'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"create_elements","arguments":"{\\"elements\\":[]}"}}]}}]}\n\n',
    'data: [DONE]\n\n',
  ])

const anthropicTransport: ProviderTransport = async () =>
  responseFrom([
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你好"}}\n\n',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"create_elements"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"elements\\":[]}"}}\n\n',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ])

describe('provider adapters', () => {
  it('OpenAI-compatible 解析文本与 function call', async () => {
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: openAITransport,
    })
    const events = []
    for await (const event of adapter.stream({ model: 'gpt-test', messages: [], tools: [] })) {
      events.push(event)
    }
    expect(events.filter((event) => event.kind === 'text-delta')).toHaveLength(1)
    const call = events.find((event) => event.kind === 'tool-call')
    expect(call?.kind).toBe('tool-call')
    if (call?.kind === 'tool-call') {
      expect(call.call.toolName).toBe('create_elements')
      expect(call.call.callId).toBe('call_1')
    }
  })

  it('混合内容只输出文本，工具帧中的 null 不进入回复且不丢工具调用', async () => {
    const deltas = [
      {
        content: null,
        tool_calls: [
          { index: 0, id: 'call_null', function: { name: 'get_canvas', arguments: '{}' } },
        ],
      },
      { content: { text: '无效' } },
      {
        content: [
          { type: 'text', text: '订单' },
          { type: 'image_url' },
          { type: 'text', text: 42 },
          { type: 'text', text: ' 流程' },
        ],
        reasoning_content: '分析',
      },
      { content: ' ' },
      { content: [] },
    ]
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: async () =>
        responseFrom([
          ...deltas.map((delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n'),
          'data: [DONE]\n\n',
        ]),
    })
    const events = []
    for await (const event of adapter.stream({ model: 'test', messages: [], tools: [] }))
      events.push(event)
    expect(events.filter((e) => e.kind === 'text-delta')).toEqual([
      { kind: 'text-delta', text: '订单 流程' },
      { kind: 'text-delta', text: ' ' },
    ])
    expect(events).toContainEqual({ kind: 'thinking-delta', text: '分析' })
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'tool-call',
        call: expect.objectContaining({ callId: 'call_null' }),
      }),
    )
  })

  it('OpenAI-compatible 把 system context 放到 messages 首位', async () => {
    let body: Record<string, unknown> | undefined
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: [DONE]\n\n'])
      },
    })

    for await (const event of adapter.stream({
      model: 'gpt-test',
      messages: [{ role: 'user', content: '用户' }],
      tools: [],
      system: '画布上下文',
    })) {
      void event
    }

    expect((body?.messages as Array<{ role: string; content: string }>)[0]).toEqual({
      role: 'system',
      content: '画布上下文',
    })
  })

  it('Anthropic 把 system context 放在顶层 system 字段', async () => {
    let body: Record<string, unknown> | undefined
    const adapter = new AnthropicAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: {"type":"message_stop"}\n\n'])
      },
    })

    for await (const event of adapter.stream({
      model: 'claude-test',
      messages: [{ role: 'user', content: '用户' }],
      tools: [],
      system: '画布上下文',
    })) {
      void event
    }

    expect(body?.system).toBe('画布上下文')
  })

  it('Anthropic 解析 text_delta 与 tool_use', async () => {
    const adapter = new AnthropicAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: anthropicTransport,
    })
    const events = []
    for await (const event of adapter.stream({ model: 'claude-test', messages: [], tools: [] })) {
      events.push(event)
    }
    expect(events.filter((event) => event.kind === 'text-delta')).toHaveLength(1)
    const call = events.find((event) => event.kind === 'tool-call')
    expect(call?.kind).toBe('tool-call')
    if (call?.kind === 'tool-call') {
      expect(call.call.toolName).toBe('create_elements')
      expect(call.call.callId).toBe('toolu_1')
      expect(call.call.input).toEqual({ elements: [] })
    }
  })

  it('OpenAI-compatible 流缺少 [DONE]/finish_reason 时抛错, 不把截断当成功', async () => {
    const truncated: ProviderTransport = async () =>
      responseFrom([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"create_elements","arguments":"{\\"elements\\":["}}]}}]}\n\n',
      ])
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: truncated,
    })
    await expect(collect(adapter.stream({ model: 'm', messages: [], tools: [] }))).rejects.toThrow(
      '中断',
    )
  })

  it('OpenAI-compatible 的非法 function arguments 直接报错, 不用空参数执行工具', async () => {
    const broken: ProviderTransport = async () =>
      responseFrom([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"create_elements","arguments":"{not json"}}]}}]}\n\n',
        'data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ])
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: broken,
    })
    await expect(collect(adapter.stream({ model: 'm', messages: [], tools: [] }))).rejects.toThrow(
      /不是合法 JSON/,
    )
  })

  it('OpenAI-compatible 流式工具入参末尾多出一个闭合大括号时安全恢复 (#317)', async () => {
    const extraBrace: ProviderTransport = async () =>
      responseFrom([
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"create_scene","arguments":"{\\"template\\":\\"mindmap\\","}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"title\\":\\"计算机组成原理\\"}}"}}]}}]}\n\n',
        'data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ])
    const adapter = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: extraBrace,
    })
    const events = []
    for await (const event of adapter.stream({ model: 'm', messages: [], tools: [] })) {
      events.push(event)
    }
    const call = events.find((event) => event.kind === 'tool-call')
    expect(call?.kind).toBe('tool-call')
    if (call?.kind === 'tool-call') {
      expect(call.call.toolName).toBe('create_scene')
      expect(call.call.input).toEqual({ template: 'mindmap', title: '计算机组成原理' })
    }
  })

  it('Anthropic 流缺少 message_stop 时抛错', async () => {
    const truncated: ProviderTransport = async () =>
      responseFrom([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"create_elements"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      ])
    const adapter = new AnthropicAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: truncated,
    })
    await expect(collect(adapter.stream({ model: 'm', messages: [], tools: [] }))).rejects.toThrow(
      'message_stop',
    )
  })
  it('imageSupport=false 时纯文本 provider 不接收 image block', async () => {
    const image = { mediaType: 'image/png' as const, data: 'aGVsbG8=' }
    let openaiBody: Record<string, unknown> | undefined
    const openai = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      imageSupport: false,
      fetchImpl: async (_url, init) => {
        openaiBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: [DONE]\n\n'])
      },
    })
    for await (const _event of openai.stream({
      model: 'm',
      messages: [{ role: 'user', content: '看这张图', images: [image] }],
      tools: [],
    })) {
      void _event
    }
    const openaiMessages = openaiBody?.messages as Array<{ role: string; content: unknown }>
    expect(openaiMessages[0]?.content).toBe('看这张图')

    let anthropicBody: Record<string, unknown> | undefined
    const anthropic = new AnthropicAdapter({
      baseURL: 'http://provider.test/v1',
      imageSupport: false,
      fetchImpl: async (_url, init) => {
        anthropicBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: {"type":"message_stop"}\n\n'])
      },
    })
    for await (const _event of anthropic.stream({
      model: 'm',
      messages: [{ role: 'user', content: '看这张图', images: [image] }],
      tools: [],
    })) {
      void _event
    }
    const anthropicMessages = anthropicBody?.messages as Array<{
      role: string
      content: Array<Record<string, unknown>>
    }>
    expect(anthropicMessages[0]?.content).toEqual([{ type: 'text', text: '看这张图' }])
  })

  it('OpenAI-compatible 与 Anthropic 把图片作为 image content block 发送', async () => {
    const image = { mediaType: 'image/webp' as const, data: 'aGVsbG8=', name: 'shot.webp' }
    let openaiBody: Record<string, unknown> | undefined
    const openai = new OpenAICompatibleAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: async (_url, init) => {
        openaiBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: [DONE]\n\n'])
      },
    })
    for await (const _event of openai.stream({
      model: 'm',
      messages: [{ role: 'user', content: '看图', images: [image] }],
      tools: [],
    })) {
      void _event
    }
    const openaiMessages = openaiBody?.messages as Array<{
      role: string
      content: Array<Record<string, unknown>>
    }>
    expect(openaiMessages[0]?.content[0]).toEqual({ type: 'text', text: '看图' })
    expect(openaiMessages[0]?.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/webp;base64,aGVsbG8=' },
    })

    let anthropicBody: Record<string, unknown> | undefined
    const anthropic = new AnthropicAdapter({
      baseURL: 'http://provider.test/v1',
      fetchImpl: async (_url, init) => {
        anthropicBody = JSON.parse(String(init.body)) as Record<string, unknown>
        return responseFrom(['data: {"type":"message_stop"}\n\n'])
      },
    })
    for await (const _event of anthropic.stream({
      model: 'm',
      messages: [{ role: 'user', content: '', images: [image] }],
      tools: [],
    })) {
      void _event
    }
    const anthropicMessages = anthropicBody?.messages as Array<{
      role: string
      content: Array<Record<string, unknown>>
    }>
    expect(anthropicMessages[0]?.content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/webp', data: 'aGVsbG8=' },
    })
  })
})
