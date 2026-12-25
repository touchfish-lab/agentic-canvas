import { normalizeUserInput } from '../userInput'
import { editScope } from '../quality/edit-scope'
import { turnConvergence } from './middleware'
/**
 * AgentHarness(M2 任务 1.1~1.4 + PR-C DSH 架构升级)。
 *
 * 职责边界:
 * - 拥有一次 turn 的完整 Runtime 消费与 tool-call/resume 循环;
 * - 支持 DSH 风格 beforeToolCall / afterToolCall 插件中间件瀑布流;
 * - 内置单轮默认 10 分钟运行时长上限（maxTurnDurationMs）、可选 maxSteps 步数上限与连续相同工具报错死循环熔断器，明确产出 stopReason;
 * - 支持运行中实时 Steering（harness.steer），无需强行中止即可在下一步注入纠偏指令;
 * - UI 只消费 HarnessEvent,不直接 for-await Runtime;
 * - session/记忆由插件观察事件后写入,harness 本身不持有 UI 状态。
 */

import type { AgentError, AgentHistoryMessage, AgentImage } from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { ContextSnapshot } from '../context/types'
import type { CanvasWriteMode } from '../runtime/providers/types'
import { planStep, type StepPlanner } from '../runtime/step-planner'
import type { SteppableRuntime } from '../runtime/step-runtime'
import {
  DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS,
  DEFAULT_MAX_TURN_DURATION_MS,
  formatTurnDurationLabel,
  runAfterToolCallWaterfall,
  runBeforeToolCallWaterfall,
  toolErrorSignature,
} from './middleware'
import type {
  AgentHarnessDeps,
  HarnessEvent,
  HarnessPlugin,
  HarnessState,
  HarnessTurnEndReason,
} from './types'

async function* emptyEvents(): AsyncIterable<HarnessEvent> {
  // 空输入不产生任何事件
}

class NonRetryableTurnError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NonRetryableTurnError'
  }
}

// 每轮独立计数。同一步并行多个工具调用命中相同错误最多在本步计 1 次，把错误交回模型自纠；
// 只有连续多个独立步骤仍重复相同错误才触发熔断。成功或错误变化均清空连续序列。
function createLoopGuard(limit: number) {
  let previous: string | null = null
  let count = 0
  let lastCountedStep: number | null = null
  return (
    call: ToolCall,
    result: ToolExecutionResult,
    decision: ReturnType<ReturnType<typeof turnConvergence>>,
    step?: number,
  ): string | null => {
    const signature = toolErrorSignature(call, result)
    if (signature === null) {
      count = 0
      previous = null
      lastCountedStep = null
    } else if (signature === previous) {
      if (step === undefined || step !== lastCountedStep) {
        count += 1
        lastCountedStep = step ?? null
      }
    } else {
      count = 1
      previous = signature
      lastCountedStep = step ?? null
    }
    if (decision.stop) return decision.reason
    if (count < limit || result.ok) return null
    return `连续 ${count} 次触发相同工具错误（${call.toolName}: ${result.message}），已自动熔断并停止本轮执行`
  }
}

let turnSeq = 0

function createTurnId(): string {
  turnSeq += 1
  return `turn-${Date.now()}-${turnSeq}`
}

function isSteppableRuntime(
  runtime: AgentHarnessDeps['runtime'],
): runtime is AgentHarnessDeps['runtime'] & SteppableRuntime {
  const candidate = runtime as unknown as Partial<SteppableRuntime>
  return (
    typeof candidate.beginTurn === 'function' &&
    typeof candidate.prepareStep === 'function' &&
    typeof candidate.streamStep === 'function' &&
    typeof candidate.resume === 'function' &&
    typeof candidate.endTurn === 'function'
  )
}

function normalizeToolFailure(call: ToolCall, error: unknown): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message: `工具桥接执行异常:${error instanceof Error ? error.message : String(error)}`,
  }
}

/**
 * 已被取消的 tool-call:返回失败结果而不是静默丢弃,
 * 保证 session 里 tool-call 与 tool-result 仍然配对(否则后续 turn 会被 provider 拒收)。
 */
function abortedToolResult(call: ToolCall): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message: '已取消本轮生成,工具未执行',
  }
}

type TurnRuntime = AgentHarnessDeps['runtime'] & {
  setAbortSignal?(signal: AbortSignal | undefined): void
  clearAbortSignal?(signal: AbortSignal | undefined): void
  setStepPlanner?(planner: StepPlanner): void
  settleReceipt?: SteppableRuntime['settleReceipt']
}
interface ActiveTurn {
  readonly runtime: TurnRuntime
  readonly id: string
  readonly controller: AbortController
  readonly startedAt: number
  timedOut: boolean
  answered?: boolean
  receiptTaken?: boolean
  endReason?: HarnessTurnEndReason
  turnEndedNotified?: boolean
}

export class AgentHarness {
  private readonly approvalResolved: AgentHarnessDeps['approvalResolved']
  private readonly flowReceipt: AgentHarnessDeps['flowReceipt']
  private readonly editReceipt: AgentHarnessDeps['editReceipt']
  private readonly localPlan: AgentHarnessDeps['localPlan']
  private readonly baseRuntime: TurnRuntime
  private get runtime() {
    return this.activeTurn?.runtime ?? this.baseRuntime
  }
  private readonly executeTool: AgentHarnessDeps['executeTool']
  private readonly guardToolCall: AgentHarnessDeps['guardToolCall']
  private readonly plugins: readonly HarnessPlugin[]
  private readonly history?: () => readonly AgentHistoryMessage[]
  private readonly context: AgentHarnessDeps['context']
  private readonly defaultWriteMode: CanvasWriteMode | undefined
  private readonly stepPlanner: StepPlanner
  private readonly maxInvalidParameterErrors: number | undefined
  private readonly maxSteps: number | null
  private readonly maxTurnDurationMs: number | null
  private readonly maxConsecutiveToolErrors: number
  private activeTurn: ActiveTurn | null = null
  private lastInput: NonNullable<AgentHarnessDeps['initialLastInput']> | null = null
  /** 本轮 create_elements 已尝试创建的散元素数(含被门禁拒绝的调用)。 */
  private createdElementsInTurn = 0
  /** 当前 turn 内的第几次模型 step;用于执行记录与 DSH 风格追踪。 */
  private currentStep = 0
  /** 运行中实时 Steering 队列：按入队顺序在下一步模型请求前注入。 */
  private steerQueue: string[] = []

  constructor(deps: AgentHarnessDeps) {
    this.baseRuntime = deps.runtime
    this.approvalResolved = deps.approvalResolved
    this.flowReceipt = deps.flowReceipt
    this.editReceipt = deps.editReceipt
    this.localPlan = deps.localPlan
    this.executeTool = deps.executeTool
    this.guardToolCall = deps.guardToolCall
    this.plugins = deps.plugins ?? []
    this.history = deps.history
    this.context = deps.context
    this.defaultWriteMode = deps.writeMode
    this.lastInput = deps.initialLastInput ?? null
    this.stepPlanner = deps.stepPlanner ?? planStep
    this.maxSteps =
      typeof deps.maxSteps === 'number' && Number.isFinite(deps.maxSteps)
        ? Math.max(1, Math.floor(deps.maxSteps))
        : null
    this.maxTurnDurationMs =
      deps.maxTurnDurationMs === Number.POSITIVE_INFINITY
        ? null
        : Math.max(
            1,
            Math.floor(
              typeof deps.maxTurnDurationMs === 'number' && Number.isFinite(deps.maxTurnDurationMs)
                ? deps.maxTurnDurationMs
                : DEFAULT_MAX_TURN_DURATION_MS,
            ),
          )
    this.maxInvalidParameterErrors = deps.maxInvalidParameterErrors
    this.maxConsecutiveToolErrors = Math.max(
      1,
      Math.floor(
        typeof deps.maxConsecutiveToolErrors === 'number' &&
          Number.isFinite(deps.maxConsecutiveToolErrors)
          ? deps.maxConsecutiveToolErrors
          : DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS,
      ),
    )
    this.baseRuntime.setStepPlanner?.(this.stepPlanner)
  }

  private guardResult(call: ToolCall, input: string): ToolExecutionResult | null {
    const rawElements = call.input.elements
    const count =
      call.toolName === 'create_elements' && Array.isArray(rawElements) ? rawElements.length : 0
    const createdBefore = this.createdElementsInTurn
    this.createdElementsInTurn += count
    const guard = this.guardToolCall?.(call, input, createdBefore)
    if (guard === undefined || guard.ok) return null
    return {
      ok: false,
      toolName: call.toolName,
      callId: call.callId,
      code: guard.code,
      message: guard.message,
    }
  }

  private async executeToolWithMiddleware(
    turn: ActiveTurn,
    call: ToolCall,
    episode: string,
    step: number,
    input: string,
  ): Promise<{
    readonly effectiveCall: ToolCall
    readonly result: ToolExecutionResult
    readonly durationMs: number
  }> {
    const startedAt = Date.now()
    const { id: turnId, controller } = turn
    let effectiveCall = call
    let result: ToolExecutionResult

    const guarded = this.guardResult(call, input)
    if (guarded !== null) {
      result = guarded
    } else {
      const before = await runBeforeToolCallWaterfall(this.plugins, {
        turnId,
        episode,
        step,
        input,
        call,
      })
      effectiveCall = before.call
      // 异步中间件返回时可能已经切换画布、超时或停止，不能再进入审批或写入。
      if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
        result = abortedToolResult(effectiveCall)
      } else if (before.kind === 'block') {
        result = before.result
      } else {
        try {
          result = await this.executeTool(effectiveCall, episode, controller.signal)
        } catch (error) {
          result = normalizeToolFailure(effectiveCall, error)
        }
      }
    }

    const durationMs = Date.now() - startedAt
    const finalResult = await runAfterToolCallWaterfall(this.plugins, {
      turnId,
      episode,
      step,
      input,
      call: effectiveCall,
      result,
      durationMs,
    })

    return {
      effectiveCall,
      result: finalResult,
      durationMs,
    }
  }

  private supportsSteering(): boolean {
    if (isSteppableRuntime(this.runtime)) {
      return (
        typeof this.runtime.injectSteer === 'function' ||
        typeof this.runtime.updateContext === 'function'
      )
    }
    return typeof this.runtime.updateContext === 'function'
  }

  private drainPendingSteers(
    turnId: string,
    step: number,
    steppableRuntime?: SteppableRuntime,
    latestContext?: ContextSnapshot,
  ): readonly HarnessEvent[] {
    if (this.steerQueue.length === 0) return []
    const batch = this.steerQueue.splice(0)
    const appliedEvents: HarnessEvent[] = []
    if (steppableRuntime?.injectSteer !== undefined) {
      for (const text of batch) {
        steppableRuntime.injectSteer(text)
        appliedEvents.push(this.emit({ kind: 'steer-applied', turnId, text, step }))
      }
      return appliedEvents
    }
    if (this.runtime.updateContext !== undefined) {
      // 将同一步积累的多条纠偏合并为单个块，避免后者覆写前者
      const baseText = latestContext?.text ?? ''
      const block = `<live_user_steering>\n${batch.join('\n')}\n</live_user_steering>`
      const combined = baseText === '' ? block : `${baseText}\n${block}`
      this.runtime.updateContext(combined, latestContext?.hash)
      for (const text of batch) {
        appliedEvents.push(this.emit({ kind: 'steer-applied', turnId, text, step }))
      }
    }
    return appliedEvents
  }

  private flushDroppedSteers(
    turnId: string,
    reason: 'max_steps' | 'max_duration' | 'loop_detected' | 'error' | 'aborted' | 'turn_ended',
  ): HarnessEvent | null {
    if (this.steerQueue.length === 0) return null
    const texts = this.steerQueue.splice(0)
    return this.emit({ kind: 'steer-dropped', turnId, texts, reason })
  }

  private hasTurnTimedOut(turn: ActiveTurn): boolean {
    if (turn.timedOut) return true
    if (this.maxTurnDurationMs !== null && Date.now() - turn.startedAt >= this.maxTurnDurationMs) {
      turn.timedOut = true
      return true
    }
    return false
  }

  private isSelectionApproval(call: ToolCall): boolean {
    return call.toolName === 'delete_elements' && this.approvalResolved?.(call.callId) === true
  }

  // 审批回传后由本地统一收尾。只报告归属于当前轮次的真实删除操作。
  private *finishWithApproval(
    turnId: string,
    episode: string,
    result: ToolExecutionResult,
    guard: string | null,
    step: number,
  ): Iterable<HarnessEvent> {
    const tx = result.ok ? result.transaction : undefined
    const evidence = this.editReceipt?.(turnId)
    const deleted =
      tx?.origin === 'agent' && tx.episode === episode
        ? tx.operations.flatMap((op) => (op.kind === 'delete' ? [op.elementId] : []))
        : []
    const affected =
      tx && evidence
        ? evidence.deletedIds(tx)
        : result.ok
          ? [...new Set([...deleted, ...result.affectedIds])]
          : []
    const confirmed =
      tx !== undefined && deleted.length > 0 && deleted.every((id) => affected.includes(id))
    const reply = confirmed
      ? '已按确认删除，事务 ' + tx.id + '。影响 ID：' + affected.join('、') + '。'
      : result.ok
        ? '未核实删除事务，请检查画布。'
        : result.message
    // 审批可能排在已提交的工具之后。合并同一轮的核实结果，只发一个最终气泡。
    const receipt = this.takeReceipt(turnId)
    const followUp =
      /(?:补齐|补充)连线/u.test(this.lastInput?.text ?? '') &&
      !(evidence?.hasNewConnector ?? receipt)
        ? '审批后未执行补线，请选中需连接的节点后发送「补齐连线」。'
        : ''
    yield this.emit({
      kind: 'text-delta',
      turnId,
      text:
        reply + followUp + '本轮已停止，其他待执行操作未继续。' + (receipt ? '\n' + receipt : ''),
    })
    yield this.emit({ kind: 'text-done', turnId })
    if (guard !== null) {
      yield this.emit({
        kind: 'guard-triggered',
        turnId,
        reason: 'loop_detected',
        message: guard,
        step,
      })
    }
    const dropped = this.flushDroppedSteers(
      turnId,
      guard !== null ? 'loop_detected' : confirmed ? 'turn_ended' : 'error',
    )
    if (dropped !== null) yield dropped
    const stopReason = guard !== null ? 'loop_detected' : confirmed ? 'completed' : 'error'
    if (this.activeTurn?.id === turnId) {
      this.activeTurn.endReason = stopReason === 'completed' ? 'completed' : 'failed'
    }
    yield this.emit({
      kind: 'turn-finished',
      turnId,
      stopReason,
    })
  }

  private *finishWithTimeout(turn: ActiveTurn, step: number): Iterable<HarnessEvent> {
    const label =
      this.maxTurnDurationMs === null
        ? formatTurnDurationLabel(DEFAULT_MAX_TURN_DURATION_MS)
        : formatTurnDurationLabel(this.maxTurnDurationMs)
    const reasonMsg = `已达到单轮最大运行时长上限（${label}），已安全停止`
    yield this.emit({
      kind: 'guard-triggered',
      turnId: turn.id,
      reason: 'max_duration',
      message: reasonMsg,
      step,
    })
    const dropped = this.flushDroppedSteers(turn.id, 'max_duration')
    if (dropped !== null) yield dropped
    if (!turn.controller.signal.aborted) turn.controller.abort()
    yield* this.endStep({ kind: 'turn-finished', turnId: turn.id, stopReason: 'max_duration' })
  }

  private takeReceipt(turnId: string) {
    // 分步入口抛错时会先于 endTurn 结算，外层异常处理不得再次消费。
    const turn = this.activeTurn
    if (turn?.id !== turnId || turn.receiptTaken) return
    turn.receiptTaken = true
    if (turn.runtime.settleReceipt) return turn.runtime.settleReceipt()
    return this.editReceipt?.(turnId)?.settle()
  }

  private *settleReceipt(turnId: string): Iterable<HarnessEvent> {
    const text = this.takeReceipt(turnId)
    if (!text) return
    yield this.emit({ kind: 'text-delta', turnId, text })
    yield this.emit({ kind: 'text-done', turnId })
  }

  // 先向 UI 与会话记录发布已生效的事务，再报告原始停止原因。
  private *endStep(
    event: Extract<HarnessEvent, { kind: 'turn-aborted' | 'turn-finished' | 'turn-failed' }>,
  ): Iterable<HarnessEvent> {
    if (this.activeTurn?.id === event.turnId) {
      this.activeTurn.endReason =
        event.kind === 'turn-aborted'
          ? 'aborted'
          : event.kind === 'turn-failed'
            ? 'failed'
            : event.stopReason === undefined || event.stopReason === 'completed'
              ? 'completed'
              : 'failed'
    }
    // 本地规划器正常收尾时已有专用回复。无正文或提前终止时才补发本轮尚未展示的结果。
    if (
      event.kind !== 'turn-finished' ||
      event.stopReason !== 'completed' ||
      !this.activeTurn?.answered
    )
      yield* this.settleReceipt(event.turnId)
    yield this.emit(event)
  }

  private notifyTurnEnd(turn: ActiveTurn): void {
    if (turn.turnEndedNotified) return
    turn.turnEndedNotified = true
    const reason: HarnessTurnEndReason = turn.endReason ?? (turn.timedOut ? 'failed' : 'aborted')
    for (const plugin of this.plugins) {
      try {
        plugin.onTurnEnd?.(turn.id, reason)
      } catch {
        // 插件清理异常不得打断主流程
      }
    }
  }

  private releaseRuntimeSignal(turn: ActiveTurn): void {
    // 优先按 identity 清理,避免抹掉后一轮刚注入的信号
    if (turn.runtime.clearAbortSignal !== undefined) {
      turn.runtime.clearAbortSignal(turn.controller.signal)
    } else if (this.activeTurn === null) {
      turn.runtime.setAbortSignal?.(undefined)
    }
  }

  /** 按身份清理底层 Runtime 上绑定的取消信号。 */
  clearAbortSignal(signal: AbortSignal | undefined): void {
    if (signal === undefined) return
    this.runtime.clearAbortSignal?.(signal)
    if (this.baseRuntime !== this.runtime) {
      this.baseRuntime.clearAbortSignal?.(signal)
    }
  }

  private emit(event: HarnessEvent): HarnessEvent {
    for (const plugin of this.plugins) {
      try {
        plugin.onEvent?.(event)
      } catch {
        // 插件是旁路能力(telemetry/memory/context),失败不能打断主 turn
      }
    }
    return event
  }

  state(): HarnessState {
    return {
      turnId: this.activeTurn?.id ?? null,
      busy: this.activeTurn !== null,
    }
  }

  /**
   * 在当前活跃 turn 运行期间追加实时纠偏指令（Steering）。
   * 空闲、已中止、空字符串或当前 Runtime 不支持实时注入时返回 false；入队成功立即广播 steer-queued 并在下一步推理前注入。
   */
  steer(raw: string): boolean {
    if (this.activeTurn === null || this.activeTurn.controller.signal.aborted) return false
    if (!this.supportsSteering()) return false
    const text = normalizeUserInput(raw)
    if (text === '') return false
    this.steerQueue.push(text)
    this.emit({ kind: 'steer-queued', turnId: this.activeTurn.id, text })
    return true
  }

  /** 后台页面可能延迟触发定时器，审批后还需核对轮次身份和实际截止时间。 */
  canExecute(signal: AbortSignal): boolean {
    const turn = this.activeTurn
    return (
      turn !== null &&
      turn.controller.signal === signal &&
      !signal.aborted &&
      !this.hasTurnTimedOut(turn)
    )
  }

  /** 取消当前 turn;未完成的工具调用不会再 resume。 */
  stop(): void {
    this.steerQueue = []
    this.activeTurn?.controller.abort()
  }

  /** 当前是否具备重试条件(不忙且存在上一轮输入)。 */
  canRetry(): boolean {
    return this.activeTurn === null && this.lastInput !== null
  }

  /** 重试上一轮用户输入;只在当前空闲时可用。 */
  retry(): AsyncIterable<HarnessEvent> | null {
    if (this.activeTurn !== null || this.lastInput === null) return null
    // 重试沿用同一输入:广播 turn-started 时带上 retry 标记,消费方据此不再记用户消息
    return this.send(this.lastInput.text, {
      retry: true,
      ...(this.lastInput.images === undefined ? {} : { images: this.lastInput.images }),
      ...(this.lastInput.writeMode === undefined ? {} : { writeMode: this.lastInput.writeMode }),
    })
  }

  /**
   * 发起一个 turn。
   *
   * 注意:守卫与 activeTurn 占位必须发生在「调用时」而不是「首次 next() 时」——
   * async generator 的函数体是懒执行的,若放在生成器里,连续两次 send() 都会通过检查。
   */
  send(
    raw: string,
    options: {
      readonly retry?: boolean
      readonly images?: readonly AgentImage[]
      readonly writeMode?: CanvasWriteMode
    } = {},
  ): AsyncIterable<HarnessEvent> {
    const images = options.images ?? []
    const input = normalizeUserInput(raw)
    if (input === '' && images.length === 0) return emptyEvents()
    if (this.activeTurn !== null) {
      throw new Error('上一轮 Agent 仍在执行,不能并发发起新 turn')
    }

    const turnId = createTurnId()
    const controller = new AbortController()
    const runtime: TurnRuntime =
      (!images.length &&
        this.localPlan?.(
          input,
          options.retry ? (this.lastInput?.mentionedIds ?? []) : undefined,
        )) ||
      this.baseRuntime
    if (runtime !== this.baseRuntime) runtime.setStepPlanner?.(this.stepPlanner)
    const turn: ActiveTurn = {
      runtime,
      id: turnId,
      controller,
      startedAt: Date.now(),
      timedOut: false,
    }
    this.createdElementsInTurn = 0
    this.currentStep = 0
    this.steerQueue = []
    this.activeTurn = turn
    runtime.setAbortSignal?.(controller.signal)
    const writeMode = options.writeMode ?? this.defaultWriteMode
    return this.runTurn(turn, input, images, options.retry === true, writeMode)
  }

  private async *runTurn(
    turn: ActiveTurn,
    input: string,
    images: readonly AgentImage[],
    isRetry: boolean,
    writeMode?: CanvasWriteMode,
  ): AsyncIterable<HarnessEvent> {
    const { id: turnId, controller } = turn
    // 必须在 turn-started 之前取历史:SessionRecorder 会在 turn-started 时写入当前 user
    let priorHistory: readonly AgentHistoryMessage[] | undefined
    let turnContext: ContextSnapshot | undefined
    try {
      priorHistory = this.history?.()
      // 重试沿用原始引用，画布内容仍按最新状态读取。旧会话缺少引用时禁止扩大范围。
      const originalIds = this.lastInput?.mentionedIds
      if (isRetry && originalIds === undefined && editScope(input) !== 'unrestricted') {
        throw new NonRetryableTurnError('原指令缺少引用记录，请重新 @ 目标后发送。')
      }
      turnContext = this.context?.(isRetry ? (originalIds ?? []) : undefined)
    } catch (error) {
      if (this.activeTurn?.id === turnId) this.activeTurn = null
      this.releaseRuntimeSignal(turn)
      turn.endReason = 'failed'
      const retryable = isRetry && !(error instanceof NonRetryableTurnError)
      yield this.emit({
        kind: 'turn-failed',
        turnId,
        retryable,
        message: error instanceof Error ? error.message : String(error),
      })
      this.notifyTurnEnd(turn)
      return
    }

    const mentionedIds = turnContext?.mentionedIds
    this.lastInput = {
      text: input,
      mentionedIds,
      ...(images.length === 0 ? {} : { images }),
      ...(writeMode === undefined ? {} : { writeMode }),
    }
    yield this.emit({
      kind: 'turn-started',
      turnId,
      input,
      ...(mentionedIds === undefined ? {} : { mentionedIds }),
      ...(isRetry ? { retry: true } : {}),
      ...(images.length === 0 ? {} : { images }),
      ...(writeMode === undefined ? {} : { writeMode }),
    })
    if (turnContext !== undefined) {
      yield this.emit({ kind: 'context-snapshot', turnId, context: turnContext })
    }

    const timeoutHandle =
      this.maxTurnDurationMs === null
        ? null
        : setTimeout(() => {
            if (!controller.signal.aborted) {
              turn.timedOut = true
              controller.abort()
            }
          }, this.maxTurnDurationMs)

    try {
      // 选区顺序明确时复用相同工具执行、事务和回执路径，不交给模型重新造框。
      const { runtime } = turn
      if (isSteppableRuntime(runtime)) {
        yield* this.runStepTurn(runtime, turn, input, images, priorHistory, turnContext, isRetry)
        return
      }
      this.currentStep = 1
      let requestSteps = 0
      let toolCallsCount = 0
      let converseHadError = false
      const loopGuard = createLoopGuard(this.maxConsecutiveToolErrors)
      const convergence = turnConvergence(this.maxInvalidParameterErrors)

      for await (const event of runtime.converse({
        message: input,
        ...(images.length === 0 ? {} : { images }),
        ...(priorHistory === undefined ? {} : { history: priorHistory }),
        ...(turnContext === undefined ? {} : { context: turnContext.text }),
        ...(turnContext === undefined ? {} : { contextHash: turnContext.hash }),
        ...(isRetry ? { isRetry: true } : {}),
      })) {
        if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
          if (this.hasTurnTimedOut(turn)) {
            yield* this.finishWithTimeout(turn, this.currentStep)
            return
          }
          const dropped = this.flushDroppedSteers(turnId, 'aborted')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-aborted', turnId })
          return
        }

        switch (event.kind) {
          case 'episode-started': {
            yield this.emit({ kind: 'episode-started', turnId, episode: event.episode })
            const preludeHost = runtime as unknown as {
              getThinkingPrelude?: (text: string) => string | undefined
            }
            const thinkingText = preludeHost.getThinkingPrelude?.(input)
            if (thinkingText !== undefined && thinkingText !== '') {
              yield this.emit({ kind: 'thinking-delta', turnId, text: thinkingText })
              yield this.emit({ kind: 'thinking-done', turnId })
            }
            break
          }

          case 'text-delta':
            if (event.text.trim()) turn.answered = true
            yield this.emit({ kind: 'text-delta', turnId, text: event.text })
            break

          case 'text-done':
            yield this.emit({ kind: 'text-done', turnId })
            break

          case 'tool-call-args-delta':
            yield this.emit({
              kind: 'tool-call-args-delta',
              turnId,
              callId: event.callId,
              toolName: event.toolName,
              delta: event.delta,
              partialJson: event.partialJson,
              episode: event.episode,
            })
            break

          case 'tool-call': {
            toolCallsCount += 1
            const effectiveStep = requestSteps > 0 ? requestSteps : toolCallsCount
            this.currentStep = effectiveStep

            if (this.hasTurnTimedOut(turn)) {
              yield* this.finishWithTimeout(turn, effectiveStep)
              return
            }

            // 仅在显式配置 maxSteps 时，于第 (maxSteps + 1) 步工具真正执行前拦截
            if (this.maxSteps !== null && effectiveStep > this.maxSteps) {
              const reasonMsg = `已达到单轮最大步数上限（${this.maxSteps} 步），已安全停止以避免无限循环`
              yield this.emit({
                kind: 'guard-triggered',
                turnId,
                reason: 'max_steps',
                message: reasonMsg,
                step: this.maxSteps,
              })
              const dropped = this.flushDroppedSteers(turnId, 'max_steps')
              if (dropped !== null) yield dropped
              controller.abort()
              yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'max_steps' })
              return
            }

            yield this.emit({
              kind: 'tool-started',
              turnId,
              call: event.call,
              episode: event.episode,
              step: this.currentStep,
            })

            // 工具执行前再检查一次:await 期间用户可能已 stop、切换画布或单轮超时
            if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
              yield this.emit({
                kind: 'tool-finished',
                turnId,
                call: event.call,
                result: abortedToolResult(event.call),
                step: this.currentStep,
                durationMs: 0,
              })
              if (this.hasTurnTimedOut(turn)) {
                yield* this.finishWithTimeout(turn, this.currentStep)
                return
              }
              const dropped = this.flushDroppedSteers(turnId, 'aborted')
              if (dropped !== null) yield dropped
              yield* this.endStep({ kind: 'turn-aborted', turnId })
              return
            }

            const { effectiveCall, result, durationMs } = await this.executeToolWithMiddleware(
              turn,
              event.call,
              event.episode,
              this.currentStep,
              input,
            )

            const decision = convergence(effectiveCall, result)
            turn.answered = false
            yield this.emit({
              kind: 'tool-finished',
              turnId,
              call: effectiveCall,
              result: decision.result,
              step: this.currentStep,
              durationMs,
            })

            if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
              if (this.hasTurnTimedOut(turn)) {
                yield* this.finishWithTimeout(turn, this.currentStep)
                return
              }
              const dropped = this.flushDroppedSteers(turnId, 'aborted')
              if (dropped !== null) yield dropped
              yield* this.endStep({ kind: 'turn-aborted', turnId })
              return
            }

            const reasonMsg = loopGuard(effectiveCall, result, decision, this.currentStep)
            if (this.isSelectionApproval(effectiveCall)) {
              runtime.resume(event.call.callId, decision.result)
              yield* this.finishWithApproval(
                turnId,
                event.episode,
                result,
                reasonMsg,
                this.currentStep,
              )
              return
            }
            if (reasonMsg !== null) {
              yield this.emit({
                kind: 'guard-triggered',
                turnId,
                reason: 'loop_detected',
                message: reasonMsg,
                step: this.currentStep,
              })
              // 回传最后一条结果，再终止事件流，不再请求下一步。
              this.runtime.resume(event.call.callId, decision.result)
              const dropped = this.flushDroppedSteers(turnId, 'loop_detected')
              if (dropped !== null) yield dropped
              controller.abort()
              yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'loop_detected' })
              return
            }

            // DSH 风格:工具执行后且确认未熔断/未中止，再刷新 context 并排空实时纠偏后 resume
            const nextContext = this.context?.(mentionedIds)
            if (nextContext !== undefined) {
              yield this.emit({ kind: 'context-snapshot', turnId, context: nextContext })
              runtime.updateContext?.(nextContext.text, nextContext.hash)
            }
            for (const steerEvent of this.drainPendingSteers(
              turnId,
              this.currentStep,
              undefined,
              nextContext,
            )) {
              yield steerEvent
            }

            runtime.resume(event.call.callId, decision.result)
            break
          }

          case 'error':
            converseHadError = true
            yield this.emit({ kind: 'error', turnId, error: event.error })
            break

          case 'request':
            requestSteps += 1
            this.currentStep = requestSteps
            yield this.emit({
              kind: 'request',
              turnId,
              provider: event.provider,
              model: event.model,
              toolNames: event.toolNames,
              ...(event.contextHash === undefined ? {} : { contextHash: event.contextHash }),
              estimatedTokens: event.estimatedTokens,
              contextWindow: event.contextWindow,
              outputTokens: event.outputTokens,
              step: this.currentStep,
            })
            break

          case 'compaction':
            yield this.emit({
              kind: 'compaction',
              turnId,
              summary: event.summary,
              compactedMessages: event.compactedMessages,
              tokensBefore: event.tokensBefore,
              tokensAfter: event.tokensAfter,
              ...(event.durable === undefined ? {} : { durable: event.durable }),
            })
            break

          case 'turn-done': {
            const dropped = this.flushDroppedSteers(
              turnId,
              converseHadError ? 'error' : 'turn_ended',
            )
            if (dropped !== null) yield dropped
            yield* this.endStep({
              kind: 'turn-finished',
              turnId,
              stopReason: converseHadError ? 'error' : 'completed',
            })
            return
          }
        }
      }

      // Runtime 流没有显式 turn-done 时的兜底
      if (this.hasTurnTimedOut(turn)) {
        yield* this.finishWithTimeout(turn, this.currentStep)
        return
      }
      const dropped = this.flushDroppedSteers(
        turnId,
        controller.signal.aborted ? 'aborted' : converseHadError ? 'error' : 'turn_ended',
      )
      if (dropped !== null) yield dropped
      yield* this.endStep(
        controller.signal.aborted
          ? { kind: 'turn-aborted', turnId }
          : { kind: 'turn-finished', turnId, stopReason: converseHadError ? 'error' : 'completed' },
      )
    } catch (error) {
      if (this.hasTurnTimedOut(turn)) {
        yield* this.finishWithTimeout(turn, this.currentStep)
        return
      }
      const message = error instanceof Error ? error.message : String(error)
      yield* this.endStep({ kind: 'turn-failed', turnId, message })
    } finally {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle)
      this.steerQueue = []
      if (this.activeTurn?.id === turnId) this.activeTurn = null
      this.releaseRuntimeSignal(turn)
      this.notifyTurnEnd(turn)
    }
  }

  private async *runStepTurn(
    runtime: TurnRuntime & SteppableRuntime,
    turn: ActiveTurn,
    input: string,
    images: readonly AgentImage[],
    priorHistory: readonly AgentHistoryMessage[] | undefined,
    turnContext: ContextSnapshot | undefined,
    isRetry: boolean,
  ): AsyncIterable<HarnessEvent> {
    const { id: turnId, controller } = turn
    const episode = runtime.beginTurn({
      message: input,
      ...(images.length === 0 ? {} : { images }),
      ...(priorHistory === undefined ? {} : { history: priorHistory }),
      ...(turnContext === undefined
        ? {}
        : { context: turnContext.text, contextHash: turnContext.hash }),
      ...(isRetry ? { isRetry: true } : {}),
    })
    try {
      yield this.emit({ kind: 'episode-started', turnId, episode })
      const verifyFlow = this.flowReceipt?.(episode) !== undefined
      let compactionSignature: string | undefined
      let step = 0
      const loopGuard = createLoopGuard(this.maxConsecutiveToolErrors)
      const convergence = turnConvergence(this.maxInvalidParameterErrors)
      let latestContext = turnContext

      while (true) {
        if (this.hasTurnTimedOut(turn)) {
          yield* this.finishWithTimeout(turn, step)
          return
        }
        step += 1
        this.currentStep = step

        // 每步 prepareStep 前排空用户运行中发送的实时 Steering 纠偏指令
        for (const steerEvent of this.drainPendingSteers(turnId, step, runtime, latestContext)) {
          yield steerEvent
        }

        const prepared = await runtime.prepareStep(this.stepPlanner)
        if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
          if (this.hasTurnTimedOut(turn)) {
            yield* this.finishWithTimeout(turn, step)
            return
          }
          const dropped = this.flushDroppedSteers(turnId, 'aborted')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-aborted', turnId })
          return
        }
        const prefix =
          prepared.compaction.summary === undefined
            ? undefined
            : `${episode}:${prepared.compaction.summary}`
        if (
          prepared.compaction.summary !== undefined &&
          prepared.compaction.compactedMessages > 0 &&
          compactionSignature !== prefix
        ) {
          compactionSignature = prefix
          yield this.emit({
            kind: 'compaction',
            turnId,
            summary: prepared.compaction.summary,
            compactedMessages: prepared.compaction.compactedMessages,
            tokensBefore: prepared.compaction.tokensBefore,
            tokensAfter: prepared.compaction.tokensAfter,
          })
        }
        yield this.emit({
          kind: 'request',
          turnId,
          provider: prepared.request.provider,
          model: prepared.request.model,
          toolNames: prepared.request.toolNames,
          ...(prepared.request.contextHash === undefined
            ? {}
            : { contextHash: prepared.request.contextHash }),
          estimatedTokens: prepared.request.estimatedTokens,
          contextWindow: prepared.request.contextWindow,
          outputTokens: prepared.request.outputTokens,
          step,
        })
        if (prepared.compaction.overBudget) {
          yield this.emit({
            kind: 'error',
            turnId,
            error: {
              code: 'context_budget_exceeded',
              message: `上下文预算不足:约 ${prepared.compaction.tokensAfter} tokens`,
              retryable: false,
            },
          })
          yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'error' })
          return
        }

        let hasTools = false
        let stepHadError = false
        let loopDetectedMessage: string | null = null
        let approval: ToolExecutionResult | undefined
        for await (const event of runtime.streamStep()) {
          if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
            if (this.hasTurnTimedOut(turn)) {
              yield* this.finishWithTimeout(turn, step)
              return
            }
            const dropped = this.flushDroppedSteers(turnId, 'aborted')
            if (dropped !== null) yield dropped
            yield* this.endStep({ kind: 'turn-aborted', turnId })
            return
          }
          switch (event.kind) {
            case 'thinking-delta':
              yield this.emit({ kind: 'thinking-delta', turnId, text: event.text })
              break
            case 'thinking-done':
              yield this.emit({ kind: 'thinking-done', turnId })
              break
            case 'thinking-meta':
              yield this.emit({
                kind: 'thinking-meta',
                turnId,
                toolCallIds: event.toolCallIds,
                ...(event.reasoningContent === undefined
                  ? {}
                  : { reasoningContent: event.reasoningContent }),
                ...(event.signature === undefined ? {} : { signature: event.signature }),
                ...(event.thinkingBlocks === undefined
                  ? {}
                  : { thinkingBlocks: event.thinkingBlocks }),
              })
              break
            case 'text-delta':
              if (verifyFlow || approval !== undefined) break
              yield this.emit({ kind: 'text-delta', turnId, text: event.text })
              break
            case 'text-done':
              if (verifyFlow || approval !== undefined) break
              yield this.emit({ kind: 'text-done', turnId })
              break
            case 'tool-call-args-delta':
              yield this.emit({
                kind: 'tool-call-args-delta',
                turnId,
                callId: event.callId,
                toolName: event.toolName,
                delta: event.delta,
                partialJson: event.partialJson,
                episode: event.episode,
              })
              break
            case 'error':
              stepHadError = true
              yield this.emit({ kind: 'error', turnId, error: event.error })
              break
            case 'compaction':
              yield this.emit({
                kind: 'compaction',
                turnId,
                summary: event.summary,
                compactedMessages: event.compactedMessages,
                tokensBefore: event.tokensBefore,
                tokensAfter: event.tokensAfter,
                ...(event.durable === undefined ? {} : { durable: event.durable }),
              })
              break
            case 'request':
              yield this.emit({
                kind: 'request',
                turnId,
                provider: event.request.provider,
                model: event.request.model,
                toolNames: event.request.toolNames,
                ...(event.request.contextHash === undefined
                  ? {}
                  : { contextHash: event.request.contextHash }),
                estimatedTokens: event.request.estimatedTokens,
                contextWindow: event.request.contextWindow,
                outputTokens: event.request.outputTokens,
                step,
              })
              break
            case 'tool-call': {
              hasTools = true
              // 同 step 并行多个 tool-call 中途已触发死循环熔断：跳过剩余工具执行但补齐 tool_result 配对
              if (loopDetectedMessage !== null || approval !== undefined) {
                const skippedResult: ToolExecutionResult = {
                  ok: false,
                  toolName: event.call.toolName,
                  callId: event.call.callId,
                  code: 'execution_failed',
                  message:
                    approval !== undefined
                      ? '已结束选区删除审批，后续操作未执行。'
                      : '当前轮已触发连续错误熔断，跳过同批次后续工具调用',
                }
                yield this.emit({
                  kind: 'tool-started',
                  turnId,
                  call: event.call,
                  episode: event.episode,
                  step,
                })
                yield this.emit({
                  kind: 'tool-finished',
                  turnId,
                  call: event.call,
                  result: skippedResult,
                  step,
                  durationMs: 0,
                })
                runtime.resume(event.call.callId, skippedResult)
                break
              }

              yield this.emit({
                kind: 'tool-started',
                turnId,
                call: event.call,
                episode: event.episode,
                step,
              })
              if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
                yield this.emit({
                  kind: 'tool-finished',
                  turnId,
                  call: event.call,
                  result: abortedToolResult(event.call),
                  step,
                  durationMs: 0,
                })
                if (this.hasTurnTimedOut(turn)) {
                  yield* this.finishWithTimeout(turn, step)
                  return
                }
                const dropped = this.flushDroppedSteers(turnId, 'aborted')
                if (dropped !== null) yield dropped
                yield* this.endStep({ kind: 'turn-aborted', turnId })
                return
              }

              const { effectiveCall, result, durationMs } = await this.executeToolWithMiddleware(
                turn,
                event.call,
                event.episode,
                step,
                input,
              )

              const decision = convergence(effectiveCall, result)
              yield this.emit({
                kind: 'tool-finished',
                turnId,
                call: effectiveCall,
                result: decision.result,
                step,
                durationMs,
              })

              if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
                if (this.hasTurnTimedOut(turn)) {
                  yield* this.finishWithTimeout(turn, step)
                  return
                }
                const dropped = this.flushDroppedSteers(turnId, 'aborted')
                if (dropped !== null) yield dropped
                yield* this.endStep({ kind: 'turn-aborted', turnId })
                return
              }

              const nextContext = this.context?.(this.lastInput?.mentionedIds)
              if (nextContext !== undefined) {
                latestContext = nextContext
                yield this.emit({ kind: 'context-snapshot', turnId, context: nextContext })
                runtime.updateContext?.(nextContext.text, nextContext.hash)
              }
              runtime.resume(event.call.callId, decision.result)
              if (this.isSelectionApproval(effectiveCall)) approval = result

              loopDetectedMessage = loopGuard(effectiveCall, result, decision, step)
              break
            }
            case 'step-done':
              break
          }
        }
        if (controller.signal.aborted || this.hasTurnTimedOut(turn)) {
          if (this.hasTurnTimedOut(turn)) {
            yield* this.finishWithTimeout(turn, step)
            return
          }
          const dropped = this.flushDroppedSteers(turnId, 'aborted')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-aborted', turnId })
          return
        }
        // 同一步同时触发熔断时，先回报已作出的审批决定。
        if (approval !== undefined) {
          yield* this.finishWithApproval(turnId, episode, approval, loopDetectedMessage, step)
          return
        }
        if (loopDetectedMessage !== null) {
          yield this.emit({
            kind: 'guard-triggered',
            turnId,
            reason: 'loop_detected',
            message: loopDetectedMessage,
            step,
          })
          const dropped = this.flushDroppedSteers(turnId, 'loop_detected')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'loop_detected' })
          return
        }
        if (stepHadError) {
          const dropped = this.flushDroppedSteers(turnId, 'error')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'error' })
          return
        }
        const reachedMaxSteps = this.maxSteps !== null && step >= this.maxSteps
        if (!hasTools) {
          // 若在纯文本输出期间收到了用户的实时 Steering 且仍在预算内，则继续下一步响应纠偏
          if (this.steerQueue.length > 0 && !reachedMaxSteps && !this.hasTurnTimedOut(turn)) {
            continue
          }
          if (verifyFlow) {
            yield this.emit({
              kind: 'text-delta',
              turnId,
              text: this.flowReceipt?.(episode) ?? '未核实本轮画布。',
            })
            yield this.emit({ kind: 'text-done', turnId })
          }
          const dropped = this.flushDroppedSteers(
            turnId,
            this.hasTurnTimedOut(turn)
              ? 'max_duration'
              : reachedMaxSteps
                ? 'max_steps'
                : 'turn_ended',
          )
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'completed' })
          return
        }
        if (this.hasTurnTimedOut(turn)) {
          yield* this.finishWithTimeout(turn, step)
          return
        }
        if (this.maxSteps !== null && step >= this.maxSteps) {
          const reasonMsg = `已达到单轮最大步数上限（${this.maxSteps} 步），已安全停止以避免无限循环`
          yield this.emit({
            kind: 'guard-triggered',
            turnId,
            reason: 'max_steps',
            message: reasonMsg,
            step,
          })
          const dropped = this.flushDroppedSteers(turnId, 'max_steps')
          if (dropped !== null) yield dropped
          yield* this.endStep({ kind: 'turn-finished', turnId, stopReason: 'max_steps' })
          return
        }
      }
    } catch (error) {
      yield* this.settleReceipt(turnId)
      throw error
    } finally {
      runtime.endTurn(episode)
    }
  }
}

/** 把 Runtime 错误统一成 harness 可消费的 message(测试与 UI 共用)。 */
export function describeHarnessError(error: AgentError): string {
  return error.message
}
