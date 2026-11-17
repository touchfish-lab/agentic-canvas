/**
 * 模型思考强度（thinkingEffort）参数注入与推理流事件解析单元测试。
 * 参照 adapters.test.ts 仅注入 HTTP 传输层 ProviderTransport。
 */

import { describe, expect, it } from 'vitest'
import {
  AnthropicAdapter,
  OpenAICompatibleAdapter,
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

  it('OpenAICompatibleAdapter 在 off 档位省略 reasoning_effort 字段', async () => {
    const captured: { body?: Record<string, unknown> } = {}
    const transport: ProviderTransport = async (_url, init) => {
      captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"直接回复"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ])
    }

    const adapter = new OpenAICompatibleAdapter({ fetchImpl: transport })
    await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'off' }))

    expect(captured.body).toBeDefined()
    expect('reasoning_effort' in captured.body!).toBe(false)
  })

  it.each([
    ['low', 2048],
    ['medium', 8192],
    ['high', 16384],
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

  it('AnthropicAdapter 在 off 档位省略 thinking 并维持原 max_tokens', async () => {
    const captured: { body?: Record<string, unknown> } = {}
    const transport: ProviderTransport = async (_url, init) => {
      captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
      return sseResponse([
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"完成"}}\n\n',
        'data: {"type":"message_stop"}\n\n',
      ])
    }

    const adapter = new AnthropicAdapter({ fetchImpl: transport, maxTokens: 3000 })
    await collectEvents(adapter.stream({ ...BASE_REQUEST, thinkingEffort: 'off' }))

    expect(captured.body?.max_tokens).toBe(3000)
    expect('thinking' in captured.body!).toBe(false)
  })
})
