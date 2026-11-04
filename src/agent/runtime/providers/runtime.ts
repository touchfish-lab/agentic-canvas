/** 通用 provider Runtime:在 adapter 之上实现 tool-call ↔ resume 循环和多轮消息。 */

import type {
  AgentEvent,
  AgentRuntime,
  AgentRuntimeProvider,
  ConversationInput,
  RuntimeDeps,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { COMPACTION_INSTRUCTION, planCompaction } from '../../context/compaction'
import {
  estimateJsonTokens,
  resolveTokenBudget,
  type TokenBudgetOptions,
} from '../../context/tokens'
import { assembleRequest } from '../request-assembly'
import { ProviderRequestError } from './errors'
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
  private readonly budget
  private readonly enableLlmSummary: boolean
  private generatedSummary: string | undefined
  private overflowSummaryAttempted = false
  private overflowDropUsed = false
  private forceCompaction = false
  private systemContext: string | undefined
  private contextHash: string | undefined
  private requestSignature: string | undefined
  private turnStartIndex = 0
  private compactionSignature: string | undefined
  private active = false

  constructor(
    adapter: ProviderAdapter,
    model: string,
    registry: RuntimeDeps['registry'],
    budgetOptions: TokenBudgetOptions & { readonly enableLlmSummary?: boolean } = {},
  ) {
    this.adapter = adapter
    this.model = model
    this.registry = registry
    this.budget = resolveTokenBudget(model, budgetOptions)
    this.enableLlmSummary = budgetOptions.enableLlmSummary ?? false
  }

  /** 当前 step 的 messages/system/tool 预算视图;压缩只影响请求,不删除内部完整历史。 */
  private buildRequest(summaryOverride?: string) {
    const tools = this.registry.list()
    const plan = planCompaction(this.messages, {
      budget: this.budget,
      ...(this.systemContext === undefined ? {} : { system: this.systemContext }),
      toolsTokens: estimateJsonTokens(tools),
      preserveFrom: this.turnStartIndex,
      retainTokens: this.budget.retainTokens,
      ...(this.forceCompaction ? { force: true } : {}),
      ...(summaryOverride === undefined ? {} : { summaryOverride }),
    })
    const systemParts = [this.systemContext, plan.systemSuffix].filter(
      (part): part is string => part !== undefined && part !== '',
    )
    const assembled = assembleRequest({
      provider: this.adapter.id,
      model: this.model,
      ...(systemParts.length === 0 ? {} : { system: systemParts.join('\n\n') }),
      messages: plan.messages,
      tools,
      ...(this.contextHash === undefined ? {} : { contextHash: this.contextHash }),
      budget: this.budget,
    })
    return { ...assembled, plan }
  }

  tools() {
    return this.registry.list()
  }

  updateContext(context: string | undefined, hash?: string): void {
    this.systemContext = context
    this.contextHash = hash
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

  private isContextOverflow(error: unknown): boolean {
    if (!(error instanceof ProviderRequestError)) return false
    if (error.status !== 400 && error.status !== 413 && error.status !== 422) return false
    return /context|token|too long|maximum|length/i.test(`${error.body} ${error.message}`)
  }

  private async generateSummary(
    oldMessages: readonly ProviderMessage[],
  ): Promise<string | undefined> {
    if (oldMessages.length === 0) return undefined
    const chunks: string[] = []
    try {
      for await (const event of this.adapter.stream({
        model: this.model,
        messages: [...oldMessages, { role: 'user', content: COMPACTION_INSTRUCTION }],
        tools: [],
        ...(this.systemContext === undefined ? {} : { system: this.systemContext }),
      })) {
        if (event.kind === 'text-delta') chunks.push(event.text)
      }
    } catch {
      return undefined
    }
    const text = chunks.join('').trim()
    return text === '' ? undefined : text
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
    this.contextHash = input.contextHash
    this.compactionSignature = undefined
    this.requestSignature = undefined
    this.generatedSummary = undefined
    this.overflowSummaryAttempted = false
    this.overflowDropUsed = false
    this.forceCompaction = false
    if (input.history !== undefined) {
      this.messages = [...input.history]
    }
    this.messages.push({ role: 'user', content: input.message })
    this.turnStartIndex = this.messages.length - 1
    yield { kind: 'episode-started', episode }

    try {
      while (true) {
        const textChunks: string[] = []
        const calls: ToolCall[] = []
        let request = this.buildRequest(this.generatedSummary)
        if (
          this.enableLlmSummary &&
          this.generatedSummary === undefined &&
          request.plan.summary !== undefined &&
          request.plan.oldMessages.length > 0
        ) {
          const generated = await this.generateSummary(request.plan.oldMessages)
          if (generated !== undefined) {
            this.generatedSummary = generated
            request = this.buildRequest(generated)
          }
        }
        if (
          request.plan.summary !== undefined &&
          request.plan.compactedMessages > 0 &&
          this.compactionSignature !== `${episode}:${request.plan.summary}`
        ) {
          this.compactionSignature = `${episode}:${request.plan.summary}`
          yield {
            kind: 'compaction',
            summary: request.plan.summary,
            compactedMessages: request.plan.compactedMessages,
            tokensBefore: request.plan.tokensBefore,
            tokensAfter: request.plan.tokensAfter,
          }
        }

        const signature = `${episode}|${request.provider}|${request.model}|${request.toolNames.join(',')}|${request.contextHash ?? ''}|${request.estimatedTokens}`
        if (signature !== this.requestSignature) {
          this.requestSignature = signature
          yield {
            kind: 'request',
            provider: request.provider,
            model: request.model,
            toolNames: request.toolNames,
            ...(request.contextHash === undefined ? {} : { contextHash: request.contextHash }),
            estimatedTokens: request.estimatedTokens,
            contextWindow: request.contextWindow,
            outputTokens: request.outputTokens,
          }
        }

        if (request.plan.overBudget) {
          yield {
            kind: 'error',
            error: {
              code: 'context_budget_exceeded',
              message: `上下文预算不足:压缩后约 ${request.plan.tokensAfter} tokens,超过 input limit ${this.budget.inputLimit}。请缩短当前指令、减少工具结果或提高 context window。`,
              retryable: false,
            },
          }
          yield { kind: 'turn-done' }
          return
        }

        let streamError: unknown
        try {
          for await (const event of this.adapter.stream({
            model: this.model,
            messages: request.messages,
            tools: request.tools,
            ...(request.system === undefined ? {} : { system: request.system }),
          })) {
            if (event.kind === 'text-delta') {
              textChunks.push(event.text)
              yield { kind: 'text-delta', text: event.text }
            } else if (event.kind === 'tool-call') {
              calls.push(event.call)
            }
          }
        } catch (error) {
          streamError = error
        }

        if (
          streamError !== undefined &&
          this.isContextOverflow(streamError) &&
          !this.overflowSummaryAttempted
        ) {
          // DSH 风格:先强制 summary,而不是直接丢历史
          this.overflowSummaryAttempted = true
          this.forceCompaction = true
          this.generatedSummary = undefined
          this.compactionSignature = undefined
          this.requestSignature = undefined
          continue
        }
        if (
          streamError !== undefined &&
          this.isContextOverflow(streamError) &&
          !this.overflowDropUsed
        ) {
          // summary 后仍 overflow:最后兜底只保留当前 turn
          this.overflowDropUsed = true
          const dropped = this.turnStartIndex
          this.messages = this.messages.slice(this.turnStartIndex)
          this.turnStartIndex = 0
          this.forceCompaction = false
          this.generatedSummary = undefined
          this.compactionSignature = undefined
          this.requestSignature = undefined
          if (dropped > 0) {
            yield {
              kind: 'compaction',
              summary:
                'Provider context overflow: dropped prior history and retried with the current turn only.',
              compactedMessages: dropped,
              tokensBefore: request.plan.tokensAfter,
              tokensAfter: request.plan.tokensAfter,
            }
          }
          continue
        }
        if (streamError !== undefined) throw streamError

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
        {
          ...(deps.config.contextWindow === undefined
            ? {}
            : { contextWindow: deps.config.contextWindow }),
          ...(deps.config.outputTokens === undefined
            ? {}
            : { outputTokens: deps.config.outputTokens }),
          enableLlmSummary: true,
        },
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
        {
          ...(deps.config.contextWindow === undefined
            ? {}
            : { contextWindow: deps.config.contextWindow }),
          ...(deps.config.outputTokens === undefined
            ? {}
            : { outputTokens: deps.config.outputTokens }),
          enableLlmSummary: true,
        },
      )
    },
  }
}
