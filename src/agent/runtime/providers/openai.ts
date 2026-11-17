/** OpenAI-compatible Chat Completions adapter(SSE + native function calling)。 */

import type { ToolDefinition } from '../../../shared/tool-protocol'
import { parseToolArguments } from './arguments'
import { ProviderRequestError } from './errors'
import { readSseData } from './sse'
import type {
  ProviderAdapter,
  ProviderMessage,
  ProviderStreamEvent,
  ProviderStreamRequest,
  ProviderTransport,
} from './types'

export interface OpenAICompatibleOptions {
  readonly baseURL?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly fetchImpl?: ProviderTransport
  readonly maxTokens?: number
  /** false:文本模型不发送 image_url content block */
  readonly imageSupport?: boolean
}

interface OpenAIAccumulator {
  id?: string
  name?: string
  arguments: string
}

function toOpenAIMessages(
  messages: readonly ProviderMessage[],
  system?: string,
  imageSupport = true,
) {
  const converted = messages.map((message) => {
    if (message.role === 'user') {
      if (message.images === undefined || message.images.length === 0 || !imageSupport) {
        return { role: 'user', content: message.content }
      }
      return {
        role: 'user',
        content: [
          ...(message.content === '' ? [] : [{ type: 'text', text: message.content }]),
          ...message.images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mediaType};base64,${image.data}` },
          })),
        ],
      }
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content,
      }
    }
    return {
      role: 'assistant',
      content: message.content === '' ? null : message.content,
      ...(message.toolCalls === undefined
        ? {}
        : {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.callId,
              type: 'function',
              function: {
                name: call.toolName,
                arguments: JSON.stringify(call.input),
              },
            })),
          }),
    }
  })
  return system === undefined || system === ''
    ? converted
    : [{ role: 'system', content: system }, ...converted]
}

function toOpenAITools(tools: readonly ToolDefinition[]) {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    },
  }))
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  readonly id = 'openai-compatible' as const
  private readonly baseURL: string
  private readonly headers: Readonly<Record<string, string>>
  private readonly fetchImpl: ProviderTransport
  private readonly maxTokens?: number
  private readonly imageSupport: boolean

  constructor(options: OpenAICompatibleOptions = {}) {
    this.baseURL = (options.baseURL ?? 'https://api.openai.com/v1').replace(/\/$/, '')
    this.headers = options.headers ?? {}
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
    this.maxTokens = options.maxTokens
    this.imageSupport = options.imageSupport ?? true
  }

  async *stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent> {
    const response = await this.fetchImpl(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        ...this.headers,
      },
      body: JSON.stringify({
        model: request.model,
        stream: true,
        messages: toOpenAIMessages(request.messages, request.system, this.imageSupport),
        ...(request.tools.length === 0 ? {} : { tools: toOpenAITools(request.tools) }),
        ...(this.maxTokens === undefined ? {} : { max_tokens: this.maxTokens }),
        ...(request.thinkingEffort !== undefined && request.thinkingEffort !== 'off'
          ? { reasoning_effort: request.thinkingEffort }
          : {}),
      }),
      signal: request.signal,
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new ProviderRequestError(
        `OpenAI-compatible 请求失败: HTTP ${response.status}`,
        response.status,
        body,
      )
    }

    const calls = new Map<number, OpenAIAccumulator>()
    let sawDone = false
    let sawFinishReason = false
    for await (const data of readSseData(response)) {
      if (data === '[DONE]') {
        sawDone = true
        break
      }
      let payload: unknown
      try {
        payload = JSON.parse(data)
      } catch {
        continue
      }
      const choice = (payload as { choices?: Array<Record<string, unknown>> }).choices?.[0]
      if (choice === undefined) continue
      if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') {
        sawFinishReason = true
      }
      const delta = choice.delta as
        | {
            content?: string
            reasoning_content?: string
            reasoning?: string
            tool_calls?: Array<{
              index?: number
              id?: string
              function?: { name?: string; arguments?: string }
            }>
          }
        | undefined
      const reasoningText =
        typeof delta?.reasoning_content === 'string'
          ? delta.reasoning_content
          : typeof delta?.reasoning === 'string'
            ? delta.reasoning
            : undefined
      if (reasoningText !== undefined && reasoningText !== '') {
        yield { kind: 'thinking-delta', text: reasoningText }
      }
      if (delta?.content !== undefined && delta.content !== '') {
        yield { kind: 'text-delta', text: delta.content }
      }
      for (const toolCall of delta?.tool_calls ?? []) {
        const index = toolCall.index ?? 0
        const acc = calls.get(index) ?? { arguments: '' }
        if (toolCall.id !== undefined) acc.id = toolCall.id
        if (toolCall.function?.name !== undefined) acc.name = toolCall.function.name
        if (toolCall.function?.arguments !== undefined) {
          acc.arguments += toolCall.function.arguments
        }
        calls.set(index, acc)
      }
    }

    // 既没有 [DONE] 也没有 finish_reason:流被截断,累积的 tool-call 可能只有半截参数
    if (!sawDone && !sawFinishReason) {
      throw new ProviderRequestError('OpenAI-compatible 流在完成前中断', 502, '')
    }

    for (const [index, call] of [...calls.entries()].sort(([a], [b]) => a - b)) {
      if (call.name === undefined) continue
      yield {
        kind: 'tool-call',
        call: {
          callId: call.id ?? `openai-call-${index}`,
          toolName: call.name,
          input: parseToolArguments(call.arguments, 'OpenAI-compatible'),
        },
      }
    }
    yield { kind: 'done' }
  }
}
