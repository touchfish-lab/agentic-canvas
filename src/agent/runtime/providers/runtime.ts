/** 通用 provider Runtime:在 adapter 之上实现 tool-call ↔ resume 循环和多轮消息。 */

import { EditReceipt, type FactReceiptSummary } from '../../quality/edit-receipt'
import { isReadOnlyToolName } from '../../../tools/read-only'
import type { AttributedTransaction } from '../../../shared/transaction'
import type { CanvasDocument } from '../../../shared/element'
import { normalizeUserInput } from '../../userInput'
import type {
  AgentEvent,
  AgentRuntime,
  AgentRuntimeProvider,
  ConversationInput,
  RuntimeDeps,
} from '../../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../../shared/tool-protocol'
import { COMPACTION_INSTRUCTION, type CompactionPlan } from '../../context/compaction'
import { resolveTokenBudget, type TokenBudgetOptions } from '../../context/tokens'
import { planStep, type StepPlanner } from '../step-planner'
import {
  describeProviderError,
  isNetworkError,
  parseProviderFailureMessage,
} from '../providerErrors'
import type { RequestAssembly } from '../request-assembly'
import type { StepPreparation, StepStreamEvent, SteppableRuntime } from '../step-runtime'
import { ToolArgumentsJsonError } from './arguments'
import { ProviderRequestError } from './errors'
import { AnthropicAdapter, type AnthropicOptions } from './anthropic'
import { OpenAICompatibleAdapter, type OpenAICompatibleOptions } from './openai'
import type {
  CanvasWriteMode,
  ProviderAdapter,
  ProviderMessage,
  ProviderStreamEvent,
  ProviderToolCall,
  ThinkingEffort,
} from './types'

/** 实时 Steering 纠偏消息的统一前缀（Provider 消息、Session 记录与面板展示共用） */
export const LIVE_STEER_PREFIX = '[实时纠偏]'

const SPLIT_BATCHES =
  '本轮剩余操作请拆分为每批最多 12 个元素的小批次，每次只发一个完整调用，收到结果再继续。'
const RETRY_TOOL_CALL =
  '上一请求的工具参数 JSON 不完整，整批未执行。请只重发未完成的工具调用，勿重复说明或已执行的操作。'

function requestEvent(request: RequestAssembly): AgentEvent {
  return {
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

export function parseThinkingEffort(value: unknown): ThinkingEffort | undefined {
  if (value === 'none' || value === 'low' || value === 'high' || value === 'max') {
    return value
  }
  if (value === 'off') return 'none'
  if (value === 'medium') return 'high'
  return undefined
}

function createEpisodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    const id = crypto.randomUUID()
    if (id !== undefined) return id
  }
  return `ep-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/** 取消与真实错误分开表达:用户点停止不应被报成 provider 失败。 */
function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'AbortError' || error.name === 'TimeoutError'
}

function toolResultContent(result: ToolExecutionResult): string {
  if (!result.ok) return `${result.code}: ${result.message}`
  const output = result.output
  const summary = result.summary ?? '已完成'
  if (!output || typeof output !== 'object') return summary
  // 同轮下一步需要看到实际改动和纠偏结果，才能对照原指令确认范围。
  if ('replayedIds' in output)
    return (
      summary +
      '\n' +
      JSON.stringify({ affectedIds: result.affectedIds, replayedIds: output.replayedIds })
    )
  if ('actualNonMentionedElements' in output || 'roadmapLinks' in output) {
    return summary + '\n' + JSON.stringify({ affectedIds: result.affectedIds, ...output })
  }
  if ('layoutWarnings' in output) {
    return summary + '\n' + JSON.stringify({ layoutWarnings: output.layoutWarnings })
  }
  return summary
}

export function parseCanvasWriteMode(value: unknown): CanvasWriteMode {
  return value === 'ask' ? 'ask' : 'edit'
}

export class ProviderRuntime implements AgentRuntime, SteppableRuntime {
  private readonly adapter: ProviderAdapter
  private readonly model: string
  private readonly registry: RuntimeDeps['registry']
  private messages: ProviderMessage[] = []
  private readonly pending = new Map<string, (result: ToolExecutionResult) => void>()
  private readonly buffered = new Map<string, ToolExecutionResult>()
  private readonly budget
  private readonly enableLlmSummary: boolean
  private readonly thinkingEffort: ThinkingEffort | undefined
  private readonly readOnly: boolean
  private planner: StepPlanner = planStep
  private generatedSummary: string | undefined
  private overflowSummaryAttempted = false
  private recoveryUsed: 'transient' | 'tool-arguments' | undefined
  private overflowDropUsed = false
  private forceCompaction = false
  private systemContext: string | undefined
  private contextHash: string | undefined
  private requestSignature: string | undefined
  private turnStartIndex = 0
  private compactionSignature: string | undefined
  private active = false
  private signal: AbortSignal | undefined
  private stepMode = false
  private preparedStep: ReturnType<ProviderRuntime['buildRequest']> | undefined
  private turnEpisode = ''

  constructor(
    adapter: ProviderAdapter,
    model: string,
    registry: RuntimeDeps['registry'],
    budgetOptions: TokenBudgetOptions & {
      readonly enableLlmSummary?: boolean
      readonly thinkingEffort?: ThinkingEffort
      readonly readOnly?: boolean
    } = {},
  ) {
    this.adapter = adapter
    this.model = model
    this.registry = registry
    this.budget = resolveTokenBudget(model, budgetOptions)
    this.enableLlmSummary = budgetOptions.enableLlmSummary ?? false
    this.thinkingEffort = budgetOptions.thinkingEffort
    this.readOnly = budgetOptions.readOnly === true
  }

  /** 当前 step 的 messages/system/tool 预算视图;压缩只影响请求,不删除内部完整历史。 */
  private buildRequest(
    summaryOverride?: string,
    retryToolCall = false,
  ): {
    readonly request: RequestAssembly
    readonly plan: CompactionPlan
  } {
    const system =
      this.recoveryUsed === 'tool-arguments'
        ? [this.systemContext, retryToolCall && RETRY_TOOL_CALL, SPLIT_BATCHES]
            .filter(Boolean)
            .join('\n')
        : this.systemContext
    const planned = this.planner({
      provider: this.adapter.id,
      model: this.model,
      messages: this.messages,
      tools: this.tools(),
      ...(system === undefined ? {} : { system }),
      ...(this.contextHash === undefined ? {} : { contextHash: this.contextHash }),
      budget: this.budget,
      preserveFrom: this.turnStartIndex,
      ...(summaryOverride === undefined ? {} : { summaryOverride }),
      ...(this.forceCompaction ? { forceCompaction: true } : {}),
    })
    return { request: planned.request, plan: planned.compaction }
  }

  tools() {
    const all = this.registry.list()
    return this.readOnly ? all.filter((def) => isReadOnlyToolName(def.name)) : all
  }

  /** 由 Harness 注入;缺省使用内置 planner,方便独立测试 Runtime。 */
  setStepPlanner(planner: StepPlanner): void {
    this.planner = planner
  }

  updateContext(context: string | undefined, hash?: string): void {
    this.systemContext = context
    this.contextHash = hash
  }

  /** 将用户运行中发送的实时纠偏指令追加到当前轮消息流，下一步 prepareStep 生效。 */
  injectSteer(text: string): void {
    const content = normalizeUserInput(text)
    if (!this.active || content === '') return
    const formatted = `${LIVE_STEER_PREFIX} ${content}`
    // 连续多条实时纠偏合并为单条 user 消息，避免严格交替协议（如 deepseek-reasoner / Anthropic）报 400
    const last = this.messages.at(-1)
    if (last?.role === 'user') {
      this.messages[this.messages.length - 1] = {
        ...last,
        content: last.content === '' ? formatted : `${last.content}\n${formatted}`,
      }
      return
    }
    this.messages.push({
      role: 'user',
      content: formatted,
    })
  }

  /** Harness 注入取消信号;abort 会直接中断上游 fetch。 */
  setAbortSignal(signal: AbortSignal | undefined): void {
    this.signal = signal
  }

  /** 只清自己注入的信号:共享 runtime 实例上不能把后一轮的取消信号抹掉。 */
  clearAbortSignal(signal: AbortSignal | undefined): void {
    if (this.signal === signal) this.signal = undefined
  }

  private readCanvas?: () => CanvasDocument
  private receipt?: EditReceipt
  private lastSummary?: FactReceiptSummary
  get currentReceipt() {
    return this.receipt
  }
  get lastReceiptSummary() {
    return this.lastSummary
  }

  setCanvasReader(read: () => CanvasDocument) {
    this.readCanvas = read
  }

  allowsCanvasWrite(tx: AttributedTransaction) {
    if (this.readOnly && tx.origin === 'agent') return false
    return this.receipt?.canApply(tx) ?? true
  }

  settleReceipt() {
    const text = this.receipt?.settle()
    if (text) this.messages.push({ role: 'assistant', content: text })
    return text
  }

  captureCanvasCommit(
    tx: AttributedTransaction,
    affectedIds: readonly string[],
    document: CanvasDocument,
  ) {
    this.receipt?.captureCommit(tx, affectedIds, document)
  }

  beginTurn(input: ConversationInput): string {
    if (this.active) throw new Error('上一轮 Agent 仍在执行')
    this.active = true
    this.stepMode = true
    const episode = createEpisodeId()
    this.recoveryUsed = undefined
    this.turnEpisode = episode
    this.receipt = this.readCanvas
      ? new EditReceipt({ read: this.readCanvas, episode, readOnly: this.readOnly })
      : undefined
    this.lastSummary = undefined
    this.systemContext = input.context
    this.contextHash = input.contextHash
    this.compactionSignature = undefined
    this.requestSignature = undefined
    this.generatedSummary = undefined
    this.overflowSummaryAttempted = false
    this.overflowDropUsed = false
    this.forceCompaction = false
    if (input.history !== undefined) this.messages = [...input.history]
    this.messages.push({
      role: 'user',
      content: input.message,
      ...(input.images === undefined ? {} : { images: input.images }),
    })
    this.turnStartIndex = this.messages.length - 1
    this.preparedStep = undefined
    return episode
  }

  async prepareStep(planner: StepPlanner): Promise<StepPreparation> {
    this.planner = planner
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
    this.preparedStep = request
    return { request: request.request, compaction: request.plan }
  }

  /** 两种入口共用恢复逻辑。只有流完整结束后，调用方才会把缓冲的工具交给执行端。 */
  private async *streamResponse(
    request: RequestAssembly,
  ): AsyncIterable<ProviderStreamEvent | { kind: 'request'; request: RequestAssembly }> {
    let previousText: string | undefined
    let retryingTool = false
    while (true) {
      let emittedArgs = false
      let hasCalls = false
      let text = ''
      try {
        for await (const event of this.adapter.stream({
          model: request.model,
          messages: request.messages,
          tools: request.tools,
          ...(request.system === undefined ? {} : { system: request.system }),
          ...(this.signal === undefined ? {} : { signal: this.signal }),
          ...(this.thinkingEffort === undefined ? {} : { thinkingEffort: this.thinkingEffort }),
        })) {
          if (event.kind === 'tool-call-args-delta') emittedArgs = true
          if (event.kind === 'tool-call') hasCalls = true
          if (event.kind === 'text-delta') {
            text += event.text
            // 已显示过说明时，先缓冲重试的前言，避免在工具执行前重复展示。
            if (previousText) continue
          }
          yield event
        }
        if (!hasCalls && previousText !== undefined) {
          const reply = text.startsWith(previousText) ? text.slice(previousText.length) : text
          if (!reply.trim() || text.trim() === previousText.trim()) {
            throw new Error('重试后仍未收到完整操作，本次修改未执行，请重试。')
          }
          if (previousText) yield { kind: 'text-delta', text: reply }
          // 允许模型追问，同时明确这次重试的执行状态，避免将文字答复误作写入回执。
          if (retryingTool) {
            yield { kind: 'text-delta', text: '\n\n【系统提示】本次重试未执行任何画布操作。' }
          }
        }
        return
      } catch (error) {
        if (this.recoveryUsed || this.signal?.aborted || isAbortError(error)) throw error
        // 流正常提前结束时适配器标记中断，连接重置时浏览器直接抛出网络异常。
        const interrupted =
          emittedArgs &&
          (error instanceof ProviderRequestError
            ? parseProviderFailureMessage(error.message)?.kind === 'interrupted'
            : text === '' && isNetworkError(error))
        const invalid =
          error instanceof ToolArgumentsJsonError ||
          ((emittedArgs || (!hasCalls && text === '')) &&
            error instanceof Error &&
            !(error instanceof ProviderRequestError) &&
            /invalid JSON|truncated|不是合法 JSON|截断/i.test(error.message))
        if (!invalid && !interrupted) throw error
        this.recoveryUsed = 'tool-arguments'
        retryingTool = emittedArgs || error instanceof ToolArgumentsJsonError
        previousText = text
        const next = this.buildRequest(this.generatedSummary, true)
        if (next.plan.overBudget) throw error
        request = next.request
        // 清除旧预览，交回 Harness 检查整轮超时和取消。
        yield { kind: 'request', request }
        this.signal?.throwIfAborted()
      }
    }
  }

  async *streamStep(): AsyncIterable<StepStreamEvent> {
    while (true) {
      const prepared = this.preparedStep
      this.preparedStep = undefined
      if (prepared === undefined) {
        yield {
          kind: 'error',
          error: { code: 'provider_error', message: 'step 未准备', retryable: true },
        }
        yield { kind: 'step-done', hasToolCalls: false }
        return
      }

      const textChunks: string[] = []
      const calls: ToolCall[] = []
      let emittedArgs = false
      let thinkingOpen = false
      try {
        for await (const event of this.streamResponse(prepared.request)) {
          if (event.kind === 'request') {
            calls.length = 0
            if (thinkingOpen) yield { kind: 'thinking-done' }
            thinkingOpen = false
            yield event
          } else if (event.kind === 'thinking-delta') {
            thinkingOpen = true
            yield { kind: 'thinking-delta', text: event.text }
          } else if (event.kind === 'text-delta') {
            if (thinkingOpen) {
              thinkingOpen = false
              yield { kind: 'thinking-done' }
            }
            textChunks.push(event.text)
            yield { kind: 'text-delta', text: event.text }
          } else if (event.kind === 'tool-call-args-delta') {
            emittedArgs = true
            if (thinkingOpen) {
              thinkingOpen = false
              yield { kind: 'thinking-done' }
            }
            yield {
              kind: 'tool-call-args-delta',
              callId: event.callId,
              toolName: event.toolName,
              delta: event.delta,
              partialJson: event.partialJson,
              episode: this.turnEpisode,
            }
          } else if (event.kind === 'tool-call') {
            if (thinkingOpen) {
              thinkingOpen = false
              yield { kind: 'thinking-done' }
            }
            calls.push(event.call)
          }
        }
        if (thinkingOpen) {
          thinkingOpen = false
          yield { kind: 'thinking-done' }
        }
      } catch (error) {
        if (isAbortError(error) || this.signal?.aborted) {
          yield {
            kind: 'error',
            error: { code: 'aborted', message: '已取消本轮生成', retryable: false },
          }
          yield { kind: 'step-done', hasToolCalls: false }
          return
        }
        // 普通网络故障仅在尚未收到正文、工具参数或调用时重试。
        const detail = error instanceof Error ? error.message : String(error)
        const transient =
          /中断|interrupted|\b50[234]\b/i.test(detail) ||
          [502, 503, 504].includes(Number((error as { status?: number })?.status))
        if (
          !this.recoveryUsed &&
          !textChunks.length &&
          !calls.length &&
          !emittedArgs &&
          transient
        ) {
          this.recoveryUsed = 'transient'
          if (thinkingOpen) yield { kind: 'thinking-done' }
          await new Promise((resolve) => setTimeout(resolve, 250))
          this.preparedStep = prepared
          // 交回 Harness 检查整轮超时和取消，再发起重试。
          yield { kind: 'request', request: this.preparedStep.request }
          continue
        }
        if (this.isContextOverflow(error) && !this.overflowSummaryAttempted) {
          this.overflowSummaryAttempted = true
          this.forceCompaction = true
          this.generatedSummary = undefined
          this.compactionSignature = undefined
          this.requestSignature = undefined
          const next = await this.prepareStep(this.planner)
          if (next.compaction.summary !== undefined) {
            yield {
              kind: 'compaction',
              summary: next.compaction.summary,
              compactedMessages: next.compaction.compactedMessages,
              tokensBefore: next.compaction.tokensBefore,
              tokensAfter: next.compaction.tokensAfter,
            }
          }
          yield { kind: 'request', request: next.request }
          if (next.compaction.overBudget) {
            yield {
              kind: 'error',
              error: {
                code: 'context_budget_exceeded',
                message: `上下文预算不足:约 ${next.compaction.tokensAfter} tokens`,
                retryable: false,
              },
            }
            yield { kind: 'step-done', hasToolCalls: false }
            return
          }
          continue
        }
        if (this.isContextOverflow(error) && !this.overflowDropUsed) {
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
              tokensBefore: 0,
              tokensAfter: 0,
            }
          }
          const next = await this.prepareStep(this.planner)
          yield { kind: 'request', request: next.request }
          continue
        }
        yield {
          kind: 'error',
          error: {
            code: 'provider_error',
            message: describeProviderError(error),
            retryable: true,
          },
        }
        yield { kind: 'step-done', hasToolCalls: false }
        return
      }

      let text = textChunks.join('')
      if (calls.length === 0) {
        if (this.receipt) {
          const verdict = this.receipt.finish(text)
          this.lastSummary = verdict.summary
          if (verdict.appendix) {
            const addition = text.trim() === '' ? verdict.appendix : `\n\n${verdict.appendix}`
            text += addition
            yield { kind: 'text-delta', text: addition }
          }
        }
        if (text !== '') {
          this.messages.push({ role: 'assistant', content: text })
          yield { kind: 'text-done' }
        }
        yield { kind: 'step-done', hasToolCalls: false }
        return
      }

      this.messages.push({
        role: 'assistant',
        content: text,
        toolCalls: calls.map((call) => ({
          callId: call.callId,
          toolName: call.toolName,
          input: call.input,
        })),
      })
      if (text !== '') yield { kind: 'text-done' }
      for (const call of calls) {
        yield { kind: 'tool-call', call, episode: this.turnEpisode }
      }
      yield { kind: 'step-done', hasToolCalls: true }
      return
    }
  }

  endTurn(): void {
    if (this.receipt && this.lastSummary === undefined) {
      this.lastSummary = this.receipt.summarize()
    }
    this.active = false
    this.stepMode = false
    this.receipt = undefined
    this.preparedStep = undefined
    this.buffered.clear()
  }

  resume(callId: string, result: ToolExecutionResult): void {
    if (this.stepMode) {
      this.receipt?.record(result)
      // step 模式下由 Harness 在工具执行后同步回填,不做 Promise 等待
      this.messages.push({
        role: 'tool',
        toolCallId: callId,
        content: toolResultContent(result),
        ...(result.ok ? {} : { isError: true }),
      })
      return
    }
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
    // 只认 provider 明确的 overflow 特征:泛化的 "length"/"maximum" 会把普通 400 误判成超长
    return /(context_length_exceeded|prompt is too long|request_too_large|maximum context|context window|too many tokens)/i.test(
      `${error.body} ${error.message}`,
    )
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
        ...(this.signal === undefined ? {} : { signal: this.signal }),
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
    this.stepMode = false
    this.recoveryUsed = undefined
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
    this.messages.push({
      role: 'user',
      content: input.message,
      ...(input.images === undefined ? {} : { images: input.images }),
    })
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

        const signature = `${episode}|${request.request.provider}|${request.request.model}|${request.request.toolNames.join(',')}|${request.request.contextHash ?? ''}|${request.request.estimatedTokens}`
        if (signature !== this.requestSignature) {
          this.requestSignature = signature
          yield requestEvent(request.request)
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
          for await (const event of this.streamResponse(request.request)) {
            if (event.kind === 'request') {
              calls.length = 0
              yield requestEvent(event.request)
            } else if (event.kind === 'text-delta') {
              textChunks.push(event.text)
              yield { kind: 'text-delta', text: event.text }
            } else if (event.kind === 'tool-call-args-delta') {
              yield {
                kind: 'tool-call-args-delta',
                callId: event.callId,
                toolName: event.toolName,
                delta: event.delta,
                partialJson: event.partialJson,
                episode,
              }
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
        error:
          isAbortError(error) || this.signal?.aborted
            ? { code: 'aborted', message: '已取消本轮生成', retryable: false }
            : {
                code: 'provider_error',
                message: describeProviderError(error),
                retryable: true,
              },
      }
      yield { kind: 'turn-done' }
    } finally {
      this.active = false
      this.signal = undefined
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
      const thinkingEffort = parseThinkingEffort(deps.config.options?.thinkingEffort)
      const readOnly = parseCanvasWriteMode(deps.config.options?.writeMode) === 'ask'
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
          ...(thinkingEffort === undefined ? {} : { thinkingEffort }),
          ...(readOnly ? { readOnly: true } : {}),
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
      const thinkingEffort = parseThinkingEffort(deps.config.options?.thinkingEffort)
      const readOnly = parseCanvasWriteMode(deps.config.options?.writeMode) === 'ask'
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
          ...(thinkingEffort === undefined ? {} : { thinkingEffort }),
          ...(readOnly ? { readOnly: true } : {}),
          enableLlmSummary: true,
        },
      )
    },
  }
}
