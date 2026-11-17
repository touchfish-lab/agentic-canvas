/** Anthropic Messages adapter(SSE + tool_use / tool_result)。 */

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
  ThinkingEffort,
} from './types'

const THINKING_BUDGET_TOKENS: Record<Exclude<ThinkingEffort, 'off'>, number> = {
  low: 2048,
  medium: 8192,
  high: 16384,
}

export interface AnthropicOptions {
  readonly baseURL?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly fetchImpl?: ProviderTransport
  readonly maxTokens?: number
  /** false:文本模型不发送 image content block */
  readonly imageSupport?: boolean
}

function toAnthropicMessages(messages: readonly ProviderMessage[], imageSupport = true) {
  const result: Array<{ role: 'user' | 'assistant'; content: unknown[] }> = []
  for (const message of messages) {
    if (message.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content,
        ...(message.isError === true ? { is_error: true } : {}),
      }
      const last = result.at(-1)
      if (last?.role === 'user') last.content.push(block)
      else result.push({ role: 'user', content: [block] })
      continue
    }
    if (message.role === 'assistant') {
      const content: unknown[] = []
      if (message.content !== '') content.push({ type: 'text', text: message.content })
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: 'tool_use',
          id: call.callId,
          name: call.toolName,
          input: call.input,
        })
      }
      result.push({ role: 'assistant', content })
      continue
    }
    result.push({
      role: 'user',
      content: [
        ...(message.content === '' ? [] : [{ type: 'text', text: message.content }]),
        ...(imageSupport ? (message.images ?? []) : []).map((image) => ({
          type: 'image',
          source: {
            type: 'base64',
            media_type: image.mediaType,
            data: image.data,
          },
        })),
      ],
    })
  }
  return result
}

function toAnthropicTools(tools: readonly ToolDefinition[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  }))
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly id = 'anthropic' as const
  private readonly baseURL: string
  private readonly headers: Readonly<Record<string, string>>
  private readonly fetchImpl: ProviderTransport
  private readonly maxTokens: number
  private readonly imageSupport: boolean

  constructor(options: AnthropicOptions = {}) {
    this.baseURL = (options.baseURL ?? 'https://api.anthropic.com/v1').replace(/\/$/, '')
    this.headers = {
      'anthropic-version': '2023-06-01',
      ...options.headers,
    }
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
    this.maxTokens = options.maxTokens ?? 2048
    this.imageSupport = options.imageSupport ?? true
  }

  async *stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent> {
    const thinkingEnabled = request.thinkingEffort !== undefined && request.thinkingEffort !== 'off'
    const budgetTokens = thinkingEnabled
      ? THINKING_BUDGET_TOKENS[request.thinkingEffort as Exclude<ThinkingEffort, 'off'>]
      : 0
    const effectiveMaxTokens = thinkingEnabled
      ? Math.max(this.maxTokens, budgetTokens + 2048)
      : this.maxTokens

    const response = await this.fetchImpl(`${this.baseURL}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        ...this.headers,
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: effectiveMaxTokens,
        stream: true,
        ...(request.system === undefined || request.system === ''
          ? {}
          : { system: request.system }),
        messages: toAnthropicMessages(request.messages, this.imageSupport),
        ...(request.tools.length === 0 ? {} : { tools: toAnthropicTools(request.tools) }),
        ...(thinkingEnabled ? { thinking: { type: 'enabled', budget_tokens: budgetTokens } } : {}),
      }),
      signal: request.signal,
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new ProviderRequestError(
        `Anthropic 请求失败: HTTP ${response.status}`,
        response.status,
        body,
      )
    }

    const toolUses = new Map<number, { id?: string; name?: string; json: string }>()
    let sawMessageStop = false
    for await (const data of readSseData(response)) {
      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(data) as Record<string, unknown>
      } catch {
        continue
      }
      const type = payload.type
      if (type === 'content_block_delta') {
        const delta = payload.delta as
          { type?: string; text?: string; thinking?: string; partial_json?: string } | undefined
        if (delta?.type === 'text_delta' && delta.text !== undefined) {
          yield { kind: 'text-delta', text: delta.text }
        } else if (
          delta?.type === 'thinking_delta' &&
          typeof delta.thinking === 'string' &&
          delta.thinking !== ''
        ) {
          yield { kind: 'thinking-delta', text: delta.thinking }
        }
        const index = typeof payload.index === 'number' ? payload.index : 0
        const acc = toolUses.get(index)
        const jsonDelta = delta?.partial_json
        if (acc !== undefined && jsonDelta !== undefined) acc.json += jsonDelta
      } else if (type === 'content_block_start') {
        const index = typeof payload.index === 'number' ? payload.index : 0
        const block = payload.content_block as
          { type?: string; id?: string; name?: string; input?: unknown } | undefined
        if (block?.type === 'tool_use') {
          toolUses.set(index, {
            ...(block.id === undefined ? {} : { id: block.id }),
            ...(block.name === undefined ? {} : { name: block.name }),
            json: '',
          })
        }
      } else if (type === 'content_block_stop') {
        const index = typeof payload.index === 'number' ? payload.index : 0
        const call = toolUses.get(index)
        if (call?.name !== undefined) {
          yield {
            kind: 'tool-call',
            call: {
              callId: call.id ?? `anthropic-call-${index}`,
              toolName: call.name,
              input: parseToolArguments(call.json, 'Anthropic'),
            },
          }
          toolUses.delete(index)
        }
      } else if (type === 'message_stop') {
        sawMessageStop = true
      } else if (type === 'error') {
        const error = payload.error as { type?: string; message?: string } | undefined
        // 带上 error.type 作为 body,让 context overflow 识别拿到 prompt is too long 等标记
        throw new ProviderRequestError(
          error?.message ?? 'Anthropic 流错误',
          400,
          `${error?.type ?? ''} ${error?.message ?? ''}`.trim(),
        )
      }
    }
    // 没有 message_stop 说明流被截断:未收完的 tool_use 不能当成完整调用
    if (!sawMessageStop) {
      throw new ProviderRequestError('Anthropic 流在 message_stop 之前中断', 502, '')
    }

    yield { kind: 'done' }
  }
}
