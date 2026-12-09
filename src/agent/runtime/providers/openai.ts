/** OpenAI-compatible Chat Completions adapter(SSE + native function calling)。 */

import type { ToolDefinition } from '../../../shared/tool-protocol'
import { parseToolArguments } from './arguments'
import { providerHttpFailure, providerStreamInterrupted } from '../providerErrors'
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

/** 判定模型是否已知不支持 OpenAI `reasoning_effort` 参数 */
export function supportsOpenAIReasoningEffort(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  if (normalized === '') return false
  if (
    normalized.startsWith('gpt-4o') ||
    normalized.startsWith('gpt-4-turbo') ||
    normalized.startsWith('gpt-3.5') ||
    normalized === 'gpt-4' ||
    normalized === 'deepseek-chat' ||
    normalized.startsWith('qwen-plus') ||
    normalized.startsWith('qwen-max') ||
    normalized.startsWith('qwen-turbo')
  ) {
    return false
  }
  return true
}

function isDeepSeekReasoner(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  return normalized.includes('reasoner') || normalized.includes('deepseek-r1')
}

function isUnsupportedReasoningError(status: number, bodyText: string): boolean {
  return (
    status === 400 &&
    /reasoning_effort|unrecognized|unknown parameter|extra_forbidden|invalid_request/i.test(
      bodyText,
    )
  )
}

function toOpenAIMessages(
  messages: readonly ProviderMessage[],
  system: string | undefined,
  imageSupport: boolean,
  model: string,
  reasoningByToolCallId: ReadonlyMap<string, string>,
) {
  const attachReasoning = isDeepSeekReasoner(model)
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
    const cachedReasoning = attachReasoning
      ? message.toolCalls
          ?.map((call) => reasoningByToolCallId.get(call.callId))
          .find((value) => value !== undefined && value !== '')
      : undefined
    return {
      role: 'assistant',
      content: message.content === '' ? null : message.content,
      ...(cachedReasoning === undefined ? {} : { reasoning_content: cachedReasoning }),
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
  private readonly reasoningByToolCallId = new Map<string, string>()

  constructor(options: OpenAICompatibleOptions = {}) {
    this.baseURL = (options.baseURL ?? 'https://api.openai.com/v1').replace(/\/$/, '')
    this.headers = options.headers ?? {}
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
    this.maxTokens = options.maxTokens
    this.imageSupport = options.imageSupport ?? true
  }

  private async sendCompletionRequest(
    request: ProviderStreamRequest,
    includeReasoningEffort: boolean,
  ): Promise<Response> {
    return this.fetchImpl(`${this.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        ...this.headers,
      },
      body: JSON.stringify({
        model: request.model,
        stream: true,
        messages: toOpenAIMessages(
          request.messages,
          request.system,
          this.imageSupport,
          request.model,
          this.reasoningByToolCallId,
        ),
        ...(request.tools.length === 0 ? {} : { tools: toOpenAITools(request.tools) }),
        ...(this.maxTokens === undefined ? {} : { max_tokens: this.maxTokens }),
        ...(includeReasoningEffort ? { reasoning_effort: request.thinkingEffort } : {}),
      }),
      signal: request.signal,
    })
  }

  async *stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent> {
    const canSendReasoning =
      request.thinkingEffort !== undefined &&
      request.thinkingEffort !== 'off' &&
      supportsOpenAIReasoningEffort(request.model)

    let response = await this.sendCompletionRequest(request, canSendReasoning)
    if (!response.ok) {
      const errorBody = await response.text().catch(() => '')
      // 对明确拒绝 reasoning_effort 的兼容网关自动去掉该参数重试一次
      if (canSendReasoning && isUnsupportedReasoningError(response.status, errorBody)) {
        response = await this.sendCompletionRequest(request, false)
        if (!response.ok) {
          const retryBody = await response.text().catch(() => '')
          throw providerHttpFailure(response.status, retryBody, response.statusText)
        }
      } else {
        throw providerHttpFailure(response.status, errorBody, response.statusText)
      }
    }

    const calls = new Map<number, OpenAIAccumulator>()
    let sawDone = false
    let sawFinishReason = false
    let accumulatedReasoning = ''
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
        accumulatedReasoning += reasoningText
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
        const argDelta = toolCall.function?.arguments
        if (argDelta !== undefined) {
          acc.arguments += argDelta
        }
        calls.set(index, acc)
        if (argDelta !== undefined && argDelta !== '' && acc.name !== undefined) {
          yield {
            kind: 'tool-call-args-delta',
            callId: acc.id ?? `openai-call-${index}`,
            toolName: acc.name,
            delta: argDelta,
            partialJson: acc.arguments,
          }
        }
      }
    }

    // 既没有 [DONE] 也没有 finish_reason:流被截断,累积的 tool-call 可能只有半截参数
    if (!sawDone && !sawFinishReason) {
      throw providerStreamInterrupted('OpenAI-compatible 流在完成前中断')
    }

    for (const [index, call] of [...calls.entries()].sort(([a], [b]) => a - b)) {
      if (call.name === undefined) continue
      const callId = call.id ?? `openai-call-${index}`
      if (accumulatedReasoning !== '') {
        this.reasoningByToolCallId.set(callId, accumulatedReasoning)
      }
      yield {
        kind: 'tool-call',
        call: {
          callId,
          toolName: call.name,
          input: parseToolArguments(call.arguments, 'OpenAI-compatible'),
        },
      }
    }
    yield { kind: 'done' }
  }
}
