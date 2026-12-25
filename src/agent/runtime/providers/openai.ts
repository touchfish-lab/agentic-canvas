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
  readonly order: number
  id?: string
  name?: string
  arguments: string
  /** 尚未发出的参数分片缓冲：等待 id 与 name 齐备后按稳定 callId 补发 */
  pendingArgs: string
  /** 首次发出 delta 时锁定的 callId，确保全流程 callId 稳定不漂移 */
  emittedCallId?: string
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

function isDeepSeekReasoningModel(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  return (
    normalized.includes('reasoner') ||
    normalized.includes('deepseek-r1') ||
    normalized.includes('deepseek-flash') ||
    normalized.includes('deepseek-v4')
  )
}

function isDeepSeekThinkingToggleModel(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  return normalized.includes('deepseek-flash') || normalized.includes('deepseek-v4')
}

function isUnsupportedReasoningError(status: number, bodyText: string): boolean {
  return (
    status === 400 &&
    /reasoning_effort|thinking|unrecognized|unknown parameter|extra_forbidden|invalid_request/i.test(
      bodyText,
    )
  )
}

type OpenAIUserContent =
  | string
  | Array<
      | { readonly type: 'text'; readonly text: string }
      | { readonly type: 'image_url'; readonly image_url: { readonly url: string } }
    >

function toOpenAIUserContent(
  message: Extract<ProviderMessage, { readonly role: 'user' }>,
  imageSupport: boolean,
): OpenAIUserContent {
  if (message.images === undefined || message.images.length === 0 || !imageSupport) {
    return message.content
  }
  return [
    ...(message.content === '' ? [] : [{ type: 'text' as const, text: message.content }]),
    ...message.images.map((image) => ({
      type: 'image_url' as const,
      image_url: { url: `data:${image.mediaType};base64,${image.data}` },
    })),
  ]
}

function mergeOpenAIUserContent(
  left: OpenAIUserContent,
  right: OpenAIUserContent,
): OpenAIUserContent {
  if (typeof left === 'string' && typeof right === 'string') {
    if (left === '') return right
    if (right === '') return left
    return `${left}\n\n${right}`
  }
  const leftParts =
    typeof left === 'string' ? (left === '' ? [] : [{ type: 'text' as const, text: left }]) : left
  const rightParts =
    typeof right === 'string'
      ? right === ''
        ? []
        : [{ type: 'text' as const, text: right }]
      : right
  return [...leftParts, ...rightParts]
}

function toOpenAIMessages(
  messages: readonly ProviderMessage[],
  system: string | undefined,
  imageSupport: boolean,
  model: string,
  reasoningByToolCallId: ReadonlyMap<string, string>,
) {
  const attachReasoning = isDeepSeekReasoningModel(model)
  const converted: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === 'user') {
      const nextContent = toOpenAIUserContent(message, imageSupport)
      const prev = converted.at(-1)
      // 合并相邻 user 消息（重试续跑、压缩检查点、撤销观察、实时纠偏），避免严格交替协议报 400
      if (prev?.role === 'user') {
        prev.content = mergeOpenAIUserContent(prev.content as OpenAIUserContent, nextContent)
      } else {
        converted.push({ role: 'user', content: nextContent })
      }
      continue
    }
    if (message.role === 'tool') {
      converted.push({
        role: 'tool',
        tool_call_id: message.toolCallId,
        content: message.content,
      })
      continue
    }
    const cachedReasoning = attachReasoning
      ? ((message.reasoningContent !== undefined && message.reasoningContent !== ''
          ? message.reasoningContent
          : undefined) ??
        message.toolCalls
          ?.map((call) => reasoningByToolCallId.get(call.callId))
          .find((value) => value !== undefined && value !== ''))
      : undefined
    converted.push({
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
    })
  }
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
        ...(includeReasoningEffort
          ? {
              ...(isDeepSeekThinkingToggleModel(request.model)
                ? { thinking: { type: 'enabled' } }
                : {}),
              reasoning_effort: request.thinkingEffort,
            }
          : {}),
      }),
      signal: request.signal,
    })
  }

  async *stream(request: ProviderStreamRequest): AsyncIterable<ProviderStreamEvent> {
    const canSendReasoning =
      request.thinkingEffort !== undefined &&
      request.thinkingEffort !== 'none' &&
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

    const calls = new Map<string, OpenAIAccumulator>()
    const bucketByIndex = new Map<number, string>()
    const bucketByCallId = new Map<string, string>()
    let lastBucketKey: string | undefined
    let nextOrder = 0
    let fallbackCallSeq = 0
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
            content?: unknown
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
      const content = streamText(delta?.content)
      if (content !== '') yield { kind: 'text-delta', text: content }
      for (const toolCall of delta?.tool_calls ?? []) {
        const rawId =
          typeof toolCall.id === 'string' && toolCall.id !== '' ? toolCall.id : undefined
        let bucketKey: string
        const idBucketKey = rawId === undefined ? undefined : bucketByCallId.get(rawId)
        if (idBucketKey !== undefined) {
          // rawId 到达时优先按 id 命中已有 accumulator：兼容网关只在首片带 index（或间歇带 index）时，
          // 不会把同一调用拆成多个 callId，也不会让多路并行调用共用 index 导致参数串接。
          bucketKey = idBucketKey
        } else if (typeof toolCall.index === 'number') {
          const existing = bucketByIndex.get(toolCall.index)
          if (existing !== undefined) {
            const sameIndexAcc = calls.get(existing)
            // 无 id 的后续分片按 index 复用；同一 index 复用于不同 id 的调用时不能合并
            // accumulator，否则 arguments 会串接成非法 JSON
            if (
              rawId === undefined ||
              sameIndexAcc === undefined ||
              sameIndexAcc.id === undefined ||
              sameIndexAcc.id === rawId
            ) {
              bucketKey = existing
            } else {
              bucketKey = `idx:${toolCall.index}:${nextOrder}`
              bucketByIndex.set(toolCall.index, bucketKey)
            }
          } else {
            bucketKey = `idx:${toolCall.index}`
            bucketByIndex.set(toolCall.index, bucketKey)
          }
        } else if (rawId !== undefined) {
          // 兼容省略 index 的并行调用：按 callId 分桶，避免多路参数拼入同一 accumulator
          bucketKey = `id:${rawId}`
        } else if (lastBucketKey !== undefined) {
          bucketKey = lastBucketKey
        } else {
          bucketKey = `seq:${nextOrder}`
        }
        lastBucketKey = bucketKey

        let acc = calls.get(bucketKey)
        if (acc === undefined) {
          acc = { order: nextOrder++, arguments: '', pendingArgs: '' }
          calls.set(bucketKey, acc)
        }
        if (rawId !== undefined) {
          bucketByCallId.set(rawId, bucketKey)
          if (acc.emittedCallId === undefined) {
            acc.id = rawId
          }
        }
        if (typeof toolCall.function?.name === 'string' && toolCall.function.name !== '') {
          acc.name = toolCall.function.name
        }
        const argDelta =
          typeof toolCall.function?.arguments === 'string' ? toolCall.function.arguments : ''
        if (argDelta !== '') {
          acc.arguments += argDelta
          acc.pendingArgs += argDelta
        }
        // 仅当调用标识与工具名都齐备时立即发出增量；首片缺 id 或 name 时先缓冲再整段补发，
        // 保证 callId 全程稳定且 deltas 拼接结果严格等于 partialJson。
        if (acc.id !== undefined && acc.name !== undefined && acc.pendingArgs !== '') {
          const callId = acc.emittedCallId ?? acc.id
          acc.emittedCallId = callId
          const flushed = acc.pendingArgs
          acc.pendingArgs = ''
          yield {
            kind: 'tool-call-args-delta',
            callId,
            toolName: acc.name,
            delta: flushed,
            partialJson: acc.arguments,
          }
        }
      }
    }

    // 既没有 [DONE] 也没有 finish_reason:流被截断,累积的 tool-call 可能只有半截参数
    if (!sawDone && !sawFinishReason) {
      throw providerStreamInterrupted('OpenAI-compatible 流在完成前中断')
    }

    const emittedCallIds: string[] = []
    for (const call of [...calls.values()].sort((a, b) => a.order - b.order)) {
      if (call.name === undefined) continue
      const callId = call.emittedCallId ?? call.id ?? `openai-call-${++fallbackCallSeq}`
      if (call.pendingArgs !== '') {
        yield {
          kind: 'tool-call-args-delta',
          callId,
          toolName: call.name,
          delta: call.pendingArgs,
          partialJson: call.arguments,
        }
        call.pendingArgs = ''
      }
      emittedCallIds.push(callId)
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
    if (accumulatedReasoning !== '' && emittedCallIds.length > 0) {
      yield {
        kind: 'thinking-meta',
        toolCallIds: emittedCallIds,
        reasoningContent: accumulatedReasoning,
      }
    }
    yield { kind: 'done' }
  }
}

// 兼容网关可能在工具帧传 null，或把文本放在内容块中。只取文本，不能跳过同帧工具调用。
function streamText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block: unknown) => {
      if (!block || typeof block !== 'object' || !('type' in block) || block.type !== 'text')
        return ''
      return 'text' in block && typeof block.text === 'string' ? block.text : ''
    })
    .join('')
}
