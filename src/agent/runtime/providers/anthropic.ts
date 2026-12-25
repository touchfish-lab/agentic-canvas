/** Anthropic Messages adapter(SSE + tool_use / tool_result)。 */

import type { ToolDefinition } from '../../../shared/tool-protocol'
import { parseToolArguments } from './arguments'
import { ProviderRequestError } from './errors'
import { providerHttpFailure, providerStreamInterrupted } from '../providerErrors'
import { readSseData } from './sse'
import type {
  ProviderAdapter,
  ProviderMessage,
  ProviderStreamEvent,
  ProviderStreamRequest,
  ProviderTransport,
  ThinkingEffort,
} from './types'

const THINKING_BUDGET_TOKENS: Record<Exclude<ThinkingEffort, 'none'>, number> = {
  low: 2048,
  high: 16384,
  max: 32768,
}

export interface AnthropicOptions {
  readonly baseURL?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly fetchImpl?: ProviderTransport
  readonly maxTokens?: number
  /** false:文本模型不发送 image content block */
  readonly imageSupport?: boolean
}

type AnthropicThinkingBlock =
  | { readonly type: 'thinking'; thinking: string; signature: string }
  | { readonly type: 'redacted_thinking'; readonly data: string }

/** 判定模型是否支持 Anthropic extended thinking(排除已确认不支持的旧系列) */
export function supportsAnthropicThinking(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  if (normalized === '') return false
  if (
    normalized.startsWith('claude-2') ||
    normalized.startsWith('claude-instant') ||
    normalized.startsWith('claude-3-opus') ||
    normalized.startsWith('claude-3-sonnet') ||
    normalized.startsWith('claude-3-haiku') ||
    normalized.startsWith('claude-3-5-') ||
    normalized.startsWith('claude-3.5-')
  ) {
    return false
  }
  return true
}

function isUnsupportedThinkingError(status: number, bodyText: string): boolean {
  return status === 400 && /thinking|budget_tokens|unknown|invalid_request/i.test(bodyText)
}

function toAnthropicMessages(
  messages: readonly ProviderMessage[],
  imageSupport: boolean,
  thinkingEnabled: boolean,
  thinkingBlocksByToolCallId: ReadonlyMap<string, readonly AnthropicThinkingBlock[]>,
) {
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
      // 多步工具调用开启 thinking 时,Anthropic 要求 assistant 消息首部附带带签名的 thinking block
      if (thinkingEnabled && message.toolCalls !== undefined) {
        const cachedBlocks =
          message.thinkingBlocks !== undefined && message.thinkingBlocks.length > 0
            ? message.thinkingBlocks
            : message.toolCalls
                .map((call) => thinkingBlocksByToolCallId.get(call.callId))
                .find((blocks) => blocks !== undefined && blocks.length > 0)
        if (cachedBlocks !== undefined) {
          content.push(...cachedBlocks)
        }
      }
      if (message.content !== '') content.push({ type: 'text', text: message.content })
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: 'tool_use',
          id: call.callId,
          name: call.toolName,
          input: call.input,
        })
      }
      if (content.length === 0) continue
      const last = result.at(-1)
      if (last?.role === 'assistant') {
        last.content.push(...content)
      } else {
        result.push({ role: 'assistant', content })
      }
      continue
    }
    const userBlocks: unknown[] = [
      ...(message.content === '' ? [] : [{ type: 'text', text: message.content }]),
      ...(imageSupport ? (message.images ?? []) : []).map((image) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: image.mediaType,
          data: image.data,
        },
      })),
    ]
    if (userBlocks.length === 0) continue
    // Anthropic 协议严格要求 user / assistant 角色交替：tool_result 后紧接实时 Steering 时合并进同一条 user 消息
    const last = result.at(-1)
    if (last?.role === 'user') {
      last.content.push(...userBlocks)
    } else {
      result.push({ role: 'user', content: userBlocks })
    }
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
  private readonly thinkingBlocksByToolCallId = new Map<string, readonly AnthropicThinkingBlock[]>()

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

  private async sendMessagesRequest(
    request: ProviderStreamRequest,
    thinkingEnabled: boolean,
    budgetTokens: number,
  ): Promise<Response> {
    const effectiveMaxTokens = thinkingEnabled
      ? Math.max(this.maxTokens, budgetTokens + 2048)
      : this.maxTokens

    return this.fetchImpl(`${this.baseURL}/messages`, {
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
        messages: toAnthropicMessages(
          request.messages,
          this.imageSupport,
          thinkingEnabled,
          this.thinkingBlocksByToolCallId,
        ),
        ...(request.tools.length === 0 ? {} : { tools: toAnthropicTools(request.tools) }),
        ...(thinkingEnabled ? { thinking: { type: 'enabled', budget_tokens: budgetTokens } } : {}),
      }),
      signal: request.signal,
    })
  }

  async *stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent> {
    const thinkingRequested =
      request.thinkingEffort !== undefined &&
      request.thinkingEffort !== 'none' &&
      supportsAnthropicThinking(request.model)
    const budgetTokens = thinkingRequested
      ? THINKING_BUDGET_TOKENS[request.thinkingEffort as Exclude<ThinkingEffort, 'none'>]
      : 0

    let response = await this.sendMessagesRequest(request, thinkingRequested, budgetTokens)
    if (!response.ok) {
      const errorBody = await response.text().catch(() => '')
      if (thinkingRequested && isUnsupportedThinkingError(response.status, errorBody)) {
        response = await this.sendMessagesRequest(request, false, 0)
        if (!response.ok) {
          const retryBody = await response.text().catch(() => '')
          throw providerHttpFailure(response.status, retryBody, response.statusText)
        }
      } else {
        throw providerHttpFailure(response.status, errorBody, response.statusText)
      }
    }

    const toolUses = new Map<
      number,
      { callId: string; name?: string; json: string; pendingJson: string }
    >()
    let fallbackCallSeq = 0
    const activeThinking = new Map<
      number,
      { type: 'thinking'; thinking: string; signature: string }
    >()
    const completedThinkingBlocks: AnthropicThinkingBlock[] = []
    const emittedToolCallIds: string[] = []
    let sawMessageStop = false

    for await (const data of readSseData(response)) {
      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(data) as Record<string, unknown>
      } catch {
        continue
      }
      const type = payload.type
      const index = typeof payload.index === 'number' ? payload.index : 0
      if (type === 'content_block_delta') {
        const delta = payload.delta as
          | {
              type?: string
              text?: string
              thinking?: string
              signature?: string
              partial_json?: string
            }
          | undefined
        if (delta?.type === 'text_delta' && delta.text !== undefined) {
          yield { kind: 'text-delta', text: delta.text }
        } else if (
          delta?.type === 'thinking_delta' &&
          typeof delta.thinking === 'string' &&
          delta.thinking !== ''
        ) {
          const active = activeThinking.get(index)
          if (active !== undefined) active.thinking += delta.thinking
          yield { kind: 'thinking-delta', text: delta.thinking }
        } else if (
          delta?.type === 'signature_delta' &&
          typeof delta.signature === 'string' &&
          delta.signature !== ''
        ) {
          const active = activeThinking.get(index)
          if (active !== undefined) active.signature += delta.signature
        } else if (
          delta?.type === 'input_json_delta' &&
          typeof delta.partial_json === 'string' &&
          delta.partial_json !== ''
        ) {
          const acc = toolUses.get(index)
          if (acc !== undefined) {
            acc.json += delta.partial_json
            acc.pendingJson += delta.partial_json
            if (acc.name !== undefined) {
              const flushed = acc.pendingJson
              acc.pendingJson = ''
              yield {
                kind: 'tool-call-args-delta',
                callId: acc.callId,
                toolName: acc.name,
                delta: flushed,
                partialJson: acc.json,
              }
            }
          }
        }
      } else if (type === 'content_block_start') {
        const block = payload.content_block as
          | {
              type?: string
              id?: string
              name?: string
              thinking?: string
              signature?: string
              data?: string
            }
          | undefined
        if (block?.type === 'tool_use') {
          const callId =
            typeof block.id === 'string' && block.id !== ''
              ? block.id
              : `anthropic-call-${++fallbackCallSeq}`
          toolUses.set(index, {
            callId,
            ...(typeof block.name === 'string' && block.name !== '' ? { name: block.name } : {}),
            json: '',
            pendingJson: '',
          })
        } else if (block?.type === 'thinking') {
          activeThinking.set(index, {
            type: 'thinking',
            thinking: typeof block.thinking === 'string' ? block.thinking : '',
            signature: typeof block.signature === 'string' ? block.signature : '',
          })
        } else if (block?.type === 'redacted_thinking' && typeof block.data === 'string') {
          completedThinkingBlocks.push({ type: 'redacted_thinking', data: block.data })
        }
      } else if (type === 'content_block_stop') {
        const thinkingBlock = activeThinking.get(index)
        if (thinkingBlock !== undefined) {
          if (thinkingBlock.thinking !== '' || thinkingBlock.signature !== '') {
            completedThinkingBlocks.push(thinkingBlock)
          }
          activeThinking.delete(index)
        }
        const call = toolUses.get(index)
        if (call?.name !== undefined) {
          if (call.pendingJson !== '') {
            yield {
              kind: 'tool-call-args-delta',
              callId: call.callId,
              toolName: call.name,
              delta: call.pendingJson,
              partialJson: call.json,
            }
            call.pendingJson = ''
          }
          emittedToolCallIds.push(call.callId)
          yield {
            kind: 'tool-call',
            call: {
              callId: call.callId,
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
      throw providerStreamInterrupted('Anthropic 流在 message_stop 之前中断')
    }

    if (completedThinkingBlocks.length > 0 && emittedToolCallIds.length > 0) {
      const snapshot = [...completedThinkingBlocks]
      for (const callId of emittedToolCallIds) {
        this.thinkingBlocksByToolCallId.set(callId, snapshot)
      }
      const primarySignature = snapshot.find(
        (block): block is Extract<AnthropicThinkingBlock, { readonly type: 'thinking' }> =>
          block.type === 'thinking' && block.signature !== '',
      )?.signature
      yield {
        kind: 'thinking-meta',
        toolCallIds: [...emittedToolCallIds],
        ...(primarySignature === undefined ? {} : { signature: primarySignature }),
        thinkingBlocks: snapshot,
      }
    }

    yield { kind: 'done' }
  }
}
