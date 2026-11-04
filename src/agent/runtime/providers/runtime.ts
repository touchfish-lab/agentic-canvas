/** 通用 provider Runtime:在 adapter 之上实现 tool-call ↔ resume 循环和多轮消息。 */

import type {
  AgentEvent,
  AgentRuntime,
  AgentRuntimeProvider,
  ConversationInput,
  RuntimeDeps,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { AnthropicAdapter, type AnthropicOptions } from './anthropic'
import { OpenAICompatibleAdapter, type OpenAICompatibleOptions } from './openai'
import type { ProviderAdapter, ProviderMessage, ProviderToolCall } from './types'

function createEpisodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    const id = crypto.randomUUID()
    if (id !== undefined) return id
  }
  return `ep-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function toolResultContent(result: ToolExecutionResult): string {
  return result.ok ? (result.summary ?? '已完成') : `${result.code}: ${result.message}`
}

export class ProviderRuntime implements AgentRuntime {
  private readonly adapter: ProviderAdapter
  private readonly model: string
  private readonly registry: RuntimeDeps['registry']
  private messages: ProviderMessage[] = []
  private readonly pending = new Map<string, (result: ToolExecutionResult) => void>()
  private readonly buffered = new Map<string, ToolExecutionResult>()
  private systemContext: string | undefined
  private active = false

  constructor(adapter: ProviderAdapter, model: string, registry: RuntimeDeps['registry']) {
    this.adapter = adapter
    this.model = model
    this.registry = registry
  }

  tools() {
    return this.registry.list()
  }

  updateContext(context: string | undefined): void {
    this.systemContext = context
  }

  resume(callId: string, result: ToolExecutionResult): void {
    const resolve = this.pending.get(callId)
    if (resolve !== undefined) {
      this.pending.delete(callId)
      resolve(result)
      return
    }
    this.buffered.set(callId, result)
  }

  private waitForResume(callId: string): Promise<ToolExecutionResult> {
    const buffered = this.buffered.get(callId)
    if (buffered !== undefined) {
      this.buffered.delete(callId)
      return Promise.resolve(buffered)
    }
    return new Promise((resolve) => {
      this.pending.set(callId, resolve)
    })
  }

  async *converse(input: ConversationInput): AsyncIterable<AgentEvent> {
    if (this.active) {
      yield {
        kind: 'error',
        error: { code: 'provider_error', message: '上一轮仍在执行', retryable: true },
      }
      yield { kind: 'turn-done' }
      return
    }
    this.active = true
    const episode = createEpisodeId()
    this.systemContext = input.context
    if (input.history !== undefined) {
      this.messages = [...input.history]
    }
    this.messages.push({ role: 'user', content: input.message })
    yield { kind: 'episode-started', episode }

    try {
      while (true) {
        const textChunks: string[] = []
        const calls: ToolCall[] = []

        for await (const event of this.adapter.stream({
          model: this.model,
          messages: this.messages,
          tools: this.registry.list(),
          ...(this.systemContext === undefined ? {} : { system: this.systemContext }),
        })) {
          if (event.kind === 'text-delta') {
            textChunks.push(event.text)
            yield { kind: 'text-delta', text: event.text }
          } else if (event.kind === 'tool-call') {
            calls.push(event.call)
          }
        }

        const text = textChunks.join('')
        if (calls.length === 0) {
          if (text !== '') {
            this.messages.push({ role: 'assistant', content: text })
            yield { kind: 'text-done' }
          }
          yield { kind: 'turn-done' }
          return
        }

        const providerCalls: ProviderToolCall[] = calls.map((call) => ({
          callId: call.callId,
          toolName: call.toolName,
          input: call.input,
        }))
        this.messages.push({ role: 'assistant', content: text, toolCalls: providerCalls })
        if (text !== '') yield { kind: 'text-done' }

        for (const call of calls) {
          yield { kind: 'tool-call', call, episode }
          const result = await this.waitForResume(call.callId)
          this.messages.push({
            role: 'tool',
            toolCallId: call.callId,
            content: toolResultContent(result),
            ...(result.ok ? {} : { isError: true }),
          })
        }
      }
    } catch (error) {
      yield {
        kind: 'error',
        error: {
          code: 'provider_error',
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
        },
      }
      yield { kind: 'turn-done' }
    } finally {
      this.active = false
    }
  }
}

export function createOpenAICompatibleProvider(
  options: OpenAICompatibleOptions = {},
): AgentRuntimeProvider {
  return {
    id: 'openai-compatible',
    createRuntime: (deps) => {
      const model = deps.config.model ?? 'gpt-4o-mini'
      return new ProviderRuntime(
        new OpenAICompatibleAdapter({
          ...options,
          ...(deps.config.baseURL === undefined ? {} : { baseURL: deps.config.baseURL }),
        }),
        model,
        deps.registry,
      )
    },
  }
}

export function createAnthropicProvider(options: AnthropicOptions = {}): AgentRuntimeProvider {
  return {
    id: 'anthropic',
    createRuntime: (deps) => {
      const model = deps.config.model ?? 'claude-sonnet-4-20250514'
      return new ProviderRuntime(
        new AnthropicAdapter({
          ...options,
          ...(deps.config.baseURL === undefined ? {} : { baseURL: deps.config.baseURL }),
        }),
        model,
        deps.registry,
      )
    },
  }
}
