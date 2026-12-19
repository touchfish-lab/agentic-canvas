/**
 * AgentPanel 与 headless AgentHarness 之间的视图适配层。
 *
 * harness 只产出领域事件;这里把它们翻译成面板的 ChatEntry / ExecutionRecordEntry,
 * 并负责 busy 状态、流式条目(含思考增量)、Dry-Run 确认挂起和 running 记录的收尾。
 */

import { normalizeUserInput } from '../userInput'
import { useLayoutEffect, useCallback, useEffect, useRef, useMemo, useState } from 'react'
import {
  AgentHarness,
  createIncrementalStreamingGhostParser,
  extractDeleteTargetIds,
  shouldRequireDestructiveDeleteConfirm,
  type StreamingGhostElement,
} from '../harness'
import { LIVE_STEER_PREFIX } from '../runtime/providers/runtime'
import { AgentSession } from '../session/session'
import {
  clearRemoteAgentEvents,
  fetchRemoteAgentEvents,
  syncRemoteAgentEvents,
} from '../session/remote'
import { CanvasAgentLock, getTabOwner } from '../session/canvasLock'
import { describeAgentImages } from '../../canvas/visual/attachments'
import { disposeSharedOcrProvider } from '../../canvas/visual/ocr'
import {
  appliedTransactions,
  retryOutputs,
  retrySelection,
  stopMessage,
} from '../session/interruption'
import { SessionRecorder } from '../session/recorder'
import { buildSessionHistory } from '../session/history'
import { closeRunningRecords, deriveSessionView } from './sessionView'
import { TurnDrafts } from './turnDrafts'
import { deriveSessionDiagnostics, type SessionDiagnostics } from '../session/diagnostics'
import { onCanvasObservation } from '../../canvas/events'
import type { PlannedChanges, ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { HarnessEvent, HarnessStopReason } from '../harness/types'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry, PendingToolApproval } from './types'

const INPUT_SUMMARY_LIMIT = 120
type ApprovalDecision = { approved: boolean; reason?: string }

function summarizeInput(input: Readonly<Record<string, unknown>>): string {
  const json = JSON.stringify(input) ?? '{}'
  return json.length > INPUT_SUMMARY_LIMIT ? `${json.slice(0, INPUT_SUMMARY_LIMIT)}…` : json
}

/** 文本是增量，工具参数是累计快照。任何非增量事件都是顺序屏障。 */
export function createFrameBuffer(apply: (event: HarnessEvent) => void) {
  let pending: HarnessEvent[] = []
  let frame: number | undefined
  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    pending = []
  }
  function flush() {
    const batch = pending
    cancel()
    for (const event of batch) apply(event)
  }
  function push(event: HarnessEvent) {
    const last = pending.at(-1)
    if (event.kind === 'text-delta' || event.kind === 'thinking-delta') {
      if (last?.kind === event.kind && last.turnId === event.turnId) {
        pending[pending.length - 1] = { ...event, text: last.text + event.text }
      } else pending.push(event)
    } else if (event.kind === 'tool-call-args-delta') {
      if (last?.kind === event.kind && last.callId === event.callId && last.turnId === event.turnId)
        pending.pop()
      pending.push(event)
    } else {
      flush()
      apply(event)
      return
    }
    if (typeof requestAnimationFrame === 'undefined') flush()
    else frame ??= requestAnimationFrame(flush)
  }
  return { push, flush, cancel }
}

let viewSeq = 0
function nextViewId(prefix: string): string {
  viewSeq += 1
  return `view-${prefix}-${viewSeq}`
}

export interface UseAgentHarnessOptions {
  readonly imageMode?: 'native' | 'local'
}

export interface CompletedTurnInfo {
  readonly turnId: string
  readonly episode: string
}

export interface UseAgentHarnessResult {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
  readonly episodePrompts: Readonly<Record<string, string>>
  readonly episodeModels: Readonly<Record<string, string>>
  readonly busy: boolean
  readonly preparing?: boolean
  /** 当前正在执行中的轮次 ID（由 turn-started 写入、轮次结束时清空；重试轮不追加 user 消息时据此精确识别活跃轮） */
  readonly activeTurnId?: string | null
  /** 最近一次正常结束的 turn 与对应 episode（用于触发原地改动回执） */
  readonly lastCompletedTurn?: CompletedTurnInfo | null
  readonly send: (
    text: string,
    images?: readonly import('../../shared/agent-runtime').AgentImage[],
    /** 首条用户消息已写入会话。未取得租约、准备失败或重试时不触发。 */
    onStarted?: () => void,
  ) => Promise<void>
  /** 运行中实时插话纠偏：将补充指令排队注入当前轮次的下一步推理 */
  readonly steer: (text: string) => boolean
  /** 当前等待在下一步生效的实时纠偏队列 */
  readonly pendingSteers: readonly string[]
  /** 最近一次 turn 的结束原因（completed / aborted / max_steps / max_duration / loop_detected / error） */
  readonly lastStopReason: HarnessStopReason | null
  readonly retry: () => Promise<void>
  readonly stop: () => void
  readonly canRetry: boolean
  /** 本轮被用户停止等需要提示一次的状态;下一次发送/重试时清除 */
  readonly notice: string | null
  readonly diagnostics: SessionDiagnostics
  /** 批量删除保护挂起时待用户确认的工具调用 */
  readonly pendingApproval: PendingToolApproval | null
  readonly approvePendingTool: () => void
  readonly rejectPendingTool: (reason?: string) => void
  /** 流式工具参数到达期间的乐观虚影列表（只读，不写入 CanvasStore） */
  readonly streamingGhosts: readonly StreamingGhostElement[]
  /** 另一个标签页持有当前画布的 Agent 写入锁 */
  readonly locked: boolean
}

export function useAgentHarness(
  deps: AgentPanelDeps,
  canvasId?: string,
  optionsOrImageMode: 'native' | 'local' | UseAgentHarnessOptions = {},
): UseAgentHarnessResult {
  const imageMode: 'native' | 'local' =
    typeof optionsOrImageMode === 'string'
      ? optionsOrImageMode
      : (optionsOrImageMode.imageMode ?? 'native')

  // owner 存在 sessionStorage:StrictMode 两次初始化/刷新后仍是同一标签页身份,
  // 因此同步 tryAcquire 不会锁定当前标签页。
  const [lockState] = useState(() => {
    const lock = new CanvasAgentLock(
      canvasId ?? 'default',
      window.localStorage,
      Date.now,
      undefined,
      getTabOwner(),
    )
    return { lock, owned: lock.tryAcquire() }
  })
  const lock = lockState.lock
  const [locked, setLocked] = useState(!lockState.owned)
  const [session] = useState(() => {
    const restored = new AgentSession(canvasId ?? 'default')
    if (lockState.owned) restored.recoverInterruptedTurns()
    return restored
  })
  const [initialView] = useState(() => deriveSessionView(session.events()))
  const [diagnostics, setDiagnostics] = useState(() => deriveSessionDiagnostics(session.events()))
  useEffect(
    () =>
      onCanvasObservation((observation) => {
        if (canvasId !== undefined && observation.canvasId !== canvasId) return
        session.append({
          kind: 'canvas',
          turnId: `canvas-${observation.type}`,
          action: observation.type,
          text: observation.text,
        })
        session.flush()
      }),
    [session, canvasId],
  )
  const [entries, setEntries] = useState<readonly ChatEntry[]>(initialView.entries)
  const [records, setRecords] = useState<readonly ExecutionRecordEntry[]>(initialView.records)
  const [episodes, setEpisodes] = useState<readonly string[]>(initialView.episodes)
  const [episodePrompts, setEpisodePrompts] = useState<Readonly<Record<string, string>>>(
    initialView.episodePrompts,
  )
  const [episodeModels, setEpisodeModels] = useState<Readonly<Record<string, string>>>(
    initialView.episodeModels,
  )
  const [remoteRestored, setRemoteRestored] = useState(false)

  useEffect(() => {
    if (import.meta.env.MODE === 'test') return
    const targetCanvasId = canvasId ?? 'default'
    session.setPersistenceHooks({
      onFlush: (id, events) => {
        void syncRemoteAgentEvents(id, events)
      },
      onClear: (id) => {
        void clearRemoteAgentEvents(id)
      },
    })

    let cancelled = false
    if (session.events().length > 0) {
      void syncRemoteAgentEvents(targetCanvasId, session.events())
    } else {
      void fetchRemoteAgentEvents(targetCanvasId).then((remoteEvents) => {
        if (cancelled || remoteEvents === null || remoteEvents.length === 0) return
        if (!session.hydrateRemoteEvents(remoteEvents)) return
        if (lock.snapshot().owned) session.recoverInterruptedTurns()
        setRemoteRestored(true)
        const restoredView = deriveSessionView(session.events())
        setEntries(restoredView.entries)
        setRecords(restoredView.records)
        setEpisodes(restoredView.episodes)
        setEpisodePrompts(restoredView.episodePrompts)
        setEpisodeModels(restoredView.episodeModels)
        setDiagnostics(deriveSessionDiagnostics(session.events()))
      })
    }

    return () => {
      cancelled = true
      session.setPersistenceHooks(undefined)
    }
  }, [canvasId, lock, session])
  const [busy, setBusy] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [lastCompletedTurn, setLastCompletedTurn] = useState<CompletedTurnInfo | null>(null)
  const [canRetry, setCanRetry] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingApproval, setPendingApproval] = useState<PendingToolApproval | null>(null)
  const [streamingGhosts, setStreamingGhosts] = useState<readonly StreamingGhostElement[]>([])
  const [pendingSteers, setPendingSteers] = useState<readonly string[]>([])
  const [lastStopReason, setLastStopReason] = useState<HarnessStopReason | null>(null)

  const busyRef = useRef(false)
  const stopRequestedRef = useRef(false)
  const pendingDepsRef = useRef<AgentPanelDeps | null>(null)
  const streamIdRef = useRef<string | null>(null)
  const thinkingIdRef = useRef<string | null>(null)
  const thinkingStartedAtRef = useRef<number | null>(null)
  const ghostsByCallRef = useRef(new Map<string, readonly StreamingGhostElement[]>())
  const ghostParserRef = useRef(createIncrementalStreamingGhostParser())
  const harnessRef = useRef<AgentHarness | null>(null)
  const depsRef = useRef(deps)
  const preparingRef = useRef(false)
  const sessionActive = useRef(true)
  const onStartedRef = useRef<(() => void) | undefined>(undefined)
  const cleanupTimerRef = useRef<number | null>(null)
  const promptByTurnRef = useRef(new Map<string, string>())
  const modelByTurnRef = useRef(new Map<string, string>())
  const episodeByTurnRef = useRef(new Map<string, string>())
  const approvalResolverRef = useRef<((decision: ApprovalDecision) => void) | null>(null)

  const recorderRef = useRef<SessionRecorder | null>(null)
  const buildHarnessInstance = useCallback(() => {
    const currentDeps = depsRef.current
    let replay: ReturnType<typeof retryOutputs> | undefined
    const drafts = new TurnDrafts()
    let decidedCall: string | undefined
    let selectedEdges: ReadonlyMap<string, string> = new Map()
    let selected: ReadonlyMap<string, string> = new Map()
    let missingOriginalSelection = false
    const recorder = new SessionRecorder(
      session,
      currentDeps.selectionLabels ? () => [...selected.keys()] : undefined,
    )
    recorderRef.current = recorder
    const executeWithDeleteGuard = async (
      call: ToolCall,
      episode: string,
      signal?: AbortSignal,
    ): Promise<ToolExecutionResult> => {
      // 页面冻结会推迟超时回调。审批返回和写入前也要按本轮截止时间核对。
      const stopped = () =>
        !sessionActive.current ||
        stopRequestedRef.current ||
        (signal !== undefined && !harnessRef.current?.canExecute(signal))
      const cancelled = (): ToolExecutionResult => ({
        ok: false,
        toolName: call.toolName,
        callId: call.callId,
        code: 'execution_failed',
        message: '本轮已停止，未执行工具',
      })
      if (stopped()) return cancelled()
      // 后台标签页 timer 被节流时 lease 可能已过期;每次工具写入前再验一次。
      // StrictMode cleanup 也会短暂释放 lease,所以无其他 owner 时先尝试重取。
      if (!lock.snapshot().owned && !lock.tryAcquire()) {
        return {
          ok: false,
          toolName: call.toolName,
          callId: call.callId,
          code: 'execution_failed',
          message: '当前标签页已失去画布写入租约,工具未执行',
        }
      }
      setLocked(false)
      const currentDeps = depsRef.current
      const prior = replay?.(call)
      if (prior) {
        if (!prior.commitItems) return prior.result
        // 新旧项混排必须按原数组预检，否则删去历史项会掩盖重复标识并改变报错下标。
        if (!currentDeps.dryRunTool) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'execution_failed',
            message: '无法预检完整重试批次，请只提交尚未执行的项',
          }
        }
        const dry = await currentDeps.dryRunTool(call, episode)
        if (stopped() || !lock.snapshot().owned) return cancelled()
        if (dry.kind === 'error') return dry.error
        if (!prior.remaining) {
          prior.commitItems()
          return prior.result
        }
        const fresh = await drafts.execute(currentDeps, prior.remaining, episode, null, signal)
        if (!fresh.ok) return fresh
        prior.commitItems()
        return {
          ...fresh,
          output: {
            ...(typeof fresh.output === 'object' ? fresh.output : {}),
            replayedIds: prior.result.affectedIds,
            remaining: prior.remaining,
          },
        }
      }
      let plan: PlannedChanges | null = null
      if (call.toolName === 'delete_elements') {
        if (currentDeps.dryRunTool !== undefined) {
          const dry = await currentDeps.dryRunTool(call, episode)
          // await 期间用户可能已点击停止：绝不继续弹出孤立确认导致 busy 永久挂死
          if (stopped()) return cancelled()
          if (dry.kind === 'error') {
            return dry.error
          }
          plan = dry.plan
        } else if (
          missingOriginalSelection ||
          selected.size ||
          selectedEdges.size ||
          shouldRequireDestructiveDeleteConfirm(call)
        ) {
          const ids = extractDeleteTargetIds(call)
          plan = {
            toolName: call.toolName,
            callId: call.callId,
            creates: [],
            updates: [],
            deletes: ids.map((id) => ({
              id,
              type: 'unknown',
            })),
          }
        }

        const names =
          plan?.deletes.flatMap(({ id }) => (selected.has(id) ? [selected.get(id)!] : [])) ?? []
        const edges =
          plan?.deletes.flatMap(({ id }) =>
            selectedEdges.has(id) ? [selectedEdges.get(id)!] : [],
          ) ?? []
        const protectedTargets = missingOriginalSelection || names.length > 0 || edges.length > 0
        if (
          plan !== null &&
          (protectedTargets || drafts.requiresApproval(currentDeps, call, episode, plan))
        ) {
          const approvalPlan = plan
          const targets = approvalPlan.deletes.map((item) => item.id)
          const fingerprint = currentDeps.deletionFingerprint?.(targets)
          const timeout = { approved: false, reason: '等待确认超时，已取消删除' }
          const decision = await new Promise<ApprovalDecision>((resolve) => {
            const wait = 30_000
            const deadline = Date.now() + wait
            const timer = window.setTimeout(() => settle(timeout), wait)
            const abort = () => settle({ approved: false, reason: '本轮已停止' })
            function settle(decision: ApprovalDecision) {
              window.clearTimeout(timer)
              signal?.removeEventListener('abort', abort)
              // 标签页暂停会延后定时器，逾期点击也必须拒绝。
              resolve(Date.now() >= deadline ? timeout : decision)
            }
            if (stopped()) return abort()
            signal?.addEventListener('abort', abort, { once: true })
            approvalResolverRef.current = settle
            setPendingApproval({
              call,
              episode,
              plan: approvalPlan,
              reason: 'destructive-delete',
              reasonLabel: `批量删除保护：即将删除 ${approvalPlan.deletes.length} 个画布元素`,
              selectionWarning: protectedTargets
                ? (names.length
                    ? '涉及已选原件：' +
                      names.join('、') +
                      '。当前删除计划会移除这些原件' +
                      (edges.length ? '及相关连线' : '') +
                      '。'
                    : '') +
                  (edges.length
                    ? '涉及选区关联线 ' + edges.length + ' 条：' + edges.join('、') + '。'
                    : '') +
                  (missingOriginalSelection
                    ? '旧会话缺少原选区记录，请先核对本次删除范围。'
                    : '删除会改变原选区或断开已有连接，需先确认。') +
                  '30 秒未确认将取消'
                : undefined,
            })
          })
          if (protectedTargets) decidedCall = call.callId
          approvalResolverRef.current = null
          setPendingApproval(null)
          if (stopped()) return cancelled()
          if (decision.approved && currentDeps.dryRunTool) {
            // 审批期间可能出现协作写入，不能将授权扩展到新出现的级联边。
            const fresh = await currentDeps.dryRunTool(call, episode)
            if (fresh.kind === 'error') return fresh.error
            const ids = new Set(approvalPlan.deletes.map((item) => item.id))
            if (
              stopped() ||
              currentDeps.deletionFingerprint?.(targets) !== fingerprint ||
              !lock.snapshot().owned ||
              fresh.plan.deletes.length !== ids.size ||
              fresh.plan.deletes.some((item) => !ids.has(item.id))
            ) {
              return {
                ok: false,
                toolName: call.toolName,
                callId: call.callId,
                code: 'execution_failed',
                message:
                  '删除范围或画布状态已改变，未执行删除。请保留原件，重新核对选区和删除范围后再提交。',
              }
            }
          }
          if (!decision.approved) {
            return {
              ok: false,
              toolName: call.toolName,
              callId: call.callId,
              code: 'execution_failed',
              message:
                decision === timeout
                  ? '等待确认超时，未执行本次删除。请保留原件，重新核对选区后重试。'
                  : protectedTargets
                    ? (decision.reason?.trim().replace(/[。！]+$/u, '') || '已取消删除') +
                      (/租约|已停止/u.test(decision.reason ?? '')
                        ? '。请在恢复编辑后保留原件并重新核对选区。'
                        : '。请保留原件，仅补缺少的节点和连线。')
                    : decision.reason && decision.reason.trim() !== ''
                      ? `用户拒绝执行该画布改动：${decision.reason.trim()}`
                      : '用户拒绝执行该画布改动，请重新规划方案',
            }
          }
        }
      }
      if (stopped()) return cancelled()
      return drafts.execute(currentDeps, call, episode, plan, signal)
    }

    const lastUser = [...session.events()]
      .reverse()
      .find(
        (event): event is Extract<typeof event, { readonly kind: 'user' }> =>
          event.kind === 'user' && event.isSteer !== true,
      )
    return new AgentHarness({
      runtime: currentDeps.runtime,
      localPlan: currentDeps.localPlan,
      flowReceipt: currentDeps.flowReceipt,
      editReceipt: currentDeps.editReceipt,
      approvalResolved: (callId) => decidedCall === callId,
      executeTool: executeWithDeleteGuard,
      ...(lastUser === undefined
        ? {}
        : {
            initialLastInput: {
              text: lastUser.text,
              mentionedIds: lastUser.mentionedIds,
              ...(lastUser.images === undefined ? {} : { images: lastUser.images }),
            },
          }),
      ...(currentDeps.guardToolCall === undefined
        ? {}
        : { guardToolCall: currentDeps.guardToolCall }),
      history: () => buildSessionHistory(session.surfaceEvents()),
      ...(currentDeps.context === undefined ? {} : { context: currentDeps.context }),
      ...(currentDeps.maxSteps === undefined ? {} : { maxSteps: currentDeps.maxSteps }),
      ...(currentDeps.maxTurnDurationMs === undefined
        ? {}
        : { maxTurnDurationMs: currentDeps.maxTurnDurationMs }),
      ...(currentDeps.maxInvalidParameterErrors === undefined
        ? {}
        : { maxInvalidParameterErrors: currentDeps.maxInvalidParameterErrors }),
      ...(currentDeps.maxConsecutiveToolErrors === undefined
        ? {}
        : { maxConsecutiveToolErrors: currentDeps.maxConsecutiveToolErrors }),
      plugins: [
        drafts,
        {
          name: 'turn-protection',
          onEvent(event) {
            if (event.kind !== 'turn-started') return
            decidedCall = undefined
            const previous = event.retry ? session.events() : undefined
            replay = previous && retryOutputs(previous)
            const protection = previous && retrySelection(previous)
            missingOriginalSelection = protection?.missing === true
            selectedEdges = currentDeps.selectionEdges?.(protection?.ids) ?? new Map()
            selected = currentDeps.selectionLabels?.(protection?.ids) ?? new Map()
          },
        },
        recorder,
        {
          name: 'composer-submission',
          onEvent(event) {
            // 与用户消息写入同步，避免首轮抽屉晚于画布进入运行态才接管输入。
            if (event.kind !== 'turn-started' || event.retry) return
            const started = onStartedRef.current
            onStartedRef.current = undefined
            started?.()
          },
        },
        ...(currentDeps.plugins ?? []),
      ],
    })
  }, [lock, session])

  useEffect(() => {
    // 运行时、插件和工具端口共享本轮依赖，配置切换后由下一轮接管。
    if (busyRef.current) {
      pendingDepsRef.current = deps
      return
    }
    depsRef.current = deps
    harnessRef.current = buildHarnessInstance()
    setCanRetry(harnessRef.current.canRetry())
  }, [deps, buildHarnessInstance, remoteRestored])

  // 在持久化钩子和锁释放前同步结束旧会话，防止快速切回时加载到悬空轮次。
  useLayoutEffect(() => {
    sessionActive.current = true
    return () => {
      sessionActive.current = false
      if (!busyRef.current) return
      recorderRef.current?.detach()
      harnessRef.current?.stop()
    }
  }, [session])

  // 组件卸载/切换画布时停止旧 turn,避免不可见会话继续写 memory。
  useEffect(() => {
    sessionActive.current = true
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current)
      cleanupTimerRef.current = null
    }
    const ghostsByCall = ghostsByCallRef.current
    const ghostParser = ghostParserRef.current
    return () => {
      sessionActive.current = false
      approvalResolverRef.current?.({ approved: false, reason: '已停止当前会话' })
      approvalResolverRef.current = null
      session.flush()
      cleanupTimerRef.current = window.setTimeout(() => {
        setPendingApproval(null)
        ghostsByCall.clear()
        ghostParser.clear()
        setStreamingGhosts([])
        harnessRef.current?.stop()
        void disposeSharedOcrProvider()
        cleanupTimerRef.current = null
      }, 0)
    }
  }, [session])

  const finalizeThinking = useCallback(() => {
    const id = thinkingIdRef.current
    if (id === null) return
    thinkingIdRef.current = null
    const startedAt = thinkingStartedAtRef.current
    thinkingStartedAtRef.current = null
    const durationMs = startedAt === null ? undefined : Math.max(0, Date.now() - startedAt)
    setEntries((prev) =>
      prev.map((entry) =>
        entry.kind === 'agent-thinking' && entry.id === id
          ? {
              ...entry,
              done: true,
              ...(durationMs === undefined ? {} : { durationMs }),
            }
          : entry,
      ),
    )
  }, [])

  useEffect(() => {
    const refreshLock = () => {
      if (lock.snapshot().owned) {
        if (!lock.renew()) setLocked(true)
        return
      }
      // 休眠后续租和审批到期可能同时触发，不把活跃轮次误当成崩溃遗留。
      approvalResolverRef.current?.({ approved: false, reason: '画布租约已失效，未执行删除' })
      if (lock.tryAcquire()) {
        if (!busyRef.current) session.recoverInterruptedTurns()
        setLocked(false)
      } else {
        setLocked(true)
      }
    }
    // 不能在 effect 同步 setState;首帧后再尝试接管
    const initialTimer = window.setTimeout(refreshLock, 0)
    const timer = window.setInterval(refreshLock, 1_000)
    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(timer)
      lock.release()
    }
  }, [lock, session])

  const syncStreamingGhosts = useCallback(() => {
    const flattened: StreamingGhostElement[] = []
    for (const list of ghostsByCallRef.current.values()) {
      flattened.push(...list)
    }
    setStreamingGhosts(flattened)
  }, [])

  const clearAllStreamingGhosts = useCallback(() => {
    ghostParserRef.current.clear()
    if (ghostsByCallRef.current.size === 0) return
    ghostsByCallRef.current.clear()
    setStreamingGhosts([])
  }, [])

  const finalizeStream = useCallback(() => {
    const id = streamIdRef.current
    if (id === null) return
    streamIdRef.current = null
    setEntries((prev) =>
      prev.map((entry) =>
        entry.kind === 'agent-text' && entry.id === id ? { ...entry, done: true } : entry,
      ),
    )
  }, [])

  const applyEvent = useCallback(
    (event: HarnessEvent): void => {
      switch (event.kind) {
        case 'turn-started':
          setActiveTurnId(event.turnId)
          setLastCompletedTurn(null)
          if (event.input.trim() !== '') {
            promptByTurnRef.current.set(event.turnId, event.input)
          }
          // 重试沿用上一轮输入:视图里已有这条用户消息,不再追加(与 SessionRecorder 一致)
          if (event.retry === true) break
          setEntries((prev) => [
            ...prev,
            {
              kind: 'user',
              id: nextViewId('user'),
              turnId: event.turnId,
              text: event.input,
              ...(event.images === undefined ? {} : { images: event.images }),
            },
          ])
          break
        case 'episode-started': {
          episodeByTurnRef.current.set(event.turnId, event.episode)
          setEpisodes((prev) => (prev.includes(event.episode) ? prev : [...prev, event.episode]))
          const prompt = promptByTurnRef.current.get(event.turnId)
          if (prompt !== undefined) {
            setEpisodePrompts((prev) => ({ ...prev, [event.episode]: prompt }))
          }
          const model = modelByTurnRef.current.get(event.turnId)
          if (model !== undefined) {
            setEpisodeModels((prev) => ({ ...prev, [event.episode]: model }))
          }
          break
        }
        case 'thinking-delta':
          if (thinkingIdRef.current === null) {
            const startedAt = Date.now()
            thinkingStartedAtRef.current = startedAt
            const id = nextViewId('thinking')
            thinkingIdRef.current = id
            setEntries((prev) => [
              ...prev,
              {
                kind: 'agent-thinking',
                id,
                turnId: event.turnId,
                text: event.text,
                done: false,
                startedAt,
              },
            ])
          } else {
            const id = thinkingIdRef.current
            setEntries((prev) =>
              prev.map((entry) =>
                entry.kind === 'agent-thinking' && entry.id === id
                  ? { ...entry, text: entry.text + event.text }
                  : entry,
              ),
            )
          }
          break
        case 'thinking-done':
          finalizeThinking()
          break
        case 'text-delta':
          finalizeThinking()
          if (streamIdRef.current === null) {
            const id = nextViewId('agent')
            streamIdRef.current = id
            setEntries((prev) => [
              ...prev,
              { kind: 'agent-text', id, turnId: event.turnId, text: event.text, done: false },
            ])
          } else {
            const id = streamIdRef.current
            setEntries((prev) =>
              prev.map((entry) =>
                entry.kind === 'agent-text' && entry.id === id
                  ? { ...entry, text: entry.text + event.text }
                  : entry,
              ),
            )
          }
          break
        case 'text-done':
          finalizeStream()
          break
        case 'tool-call-args-delta': {
          const { ghosts: parsed, changed } = ghostParserRef.current.update(
            event.callId,
            event.toolName,
            event.partialJson,
          )
          if (changed) {
            if (parsed.length > 0) {
              ghostsByCallRef.current.set(event.callId, parsed)
              syncStreamingGhosts()
            } else if (ghostsByCallRef.current.delete(event.callId)) {
              syncStreamingGhosts()
            }
          }
          break
        }
        case 'tool-started':
          finalizeThinking()
          finalizeStream()
          setRecords((prev) => [
            ...prev,
            {
              callId: event.call.callId,
              toolName: event.call.toolName,
              episode: event.episode,
              turnId: event.turnId,
              input: event.call.input,
              inputSummary: summarizeInput(event.call.input),
              status: 'running',
              ...(event.step === undefined ? {} : { step: event.step }),
            },
          ])
          break
        case 'tool-finished':
          ghostParserRef.current.delete(event.call.callId)
          if (ghostsByCallRef.current.delete(event.call.callId)) {
            syncStreamingGhosts()
          }
          setRecords((prev) =>
            prev.map((record) =>
              record.status === 'running' &&
              record.turnId === event.turnId &&
              record.callId === event.call.callId
                ? {
                    ...record,
                    toolName: event.call.toolName,
                    inputSummary: summarizeInput(event.call.input),
                    input: event.call.input,
                    status: event.result.ok ? 'success' : 'failure',
                    result: event.result,
                    ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
                  }
                : record,
            ),
          )
          break
        case 'error':
          clearAllStreamingGhosts()
          setEntries((prev) => [
            ...prev,
            {
              kind: 'error',
              id: nextViewId('error'),
              turnId: event.turnId,
              message: event.error.message,
              appliedTransactions: appliedTransactions(session.events(), event.turnId),
              retryable: event.error.retryable,
            },
          ])
          break
        case 'turn-failed':
          setActiveTurnId(null)
          clearAllStreamingGhosts()
          setEntries((prev) => [
            ...prev,
            {
              kind: 'error',
              id: nextViewId('error'),
              turnId: event.turnId,
              message: event.message,
              appliedTransactions: appliedTransactions(session.events(), event.turnId),
              retryable: event.retryable ?? true,
            },
          ])
          setRecords((prev) => closeRunningRecords(prev, '本轮失败,该工具调用没有产生结果'))
          setLastStopReason('error')
          setPendingSteers([])
          break
        case 'turn-aborted':
          setActiveTurnId(null)
          clearAllStreamingGhosts()
          setRecords((prev) => closeRunningRecords(prev, '用户已停止,该工具调用的结果未完成'))
          setEntries((prev) => [
            ...prev,
            {
              kind: 'error',
              id: nextViewId('error'),
              turnId: event.turnId,
              message: stopMessage(session.events(), event.turnId, '本轮已取消'),
              retryable: true,
            },
          ])
          setNotice('本轮已停止,可以重新输入或点重试')
          setLastStopReason('aborted')
          setPendingSteers([])
          break
        case 'guard-triggered':
          if (event.reason === 'loop_detected') {
            setEntries((prev) => [
              ...prev,
              {
                kind: 'error',
                id: nextViewId('error'),
                turnId: event.turnId,
                message: event.message,
                retryable: true,
              },
            ])
          } else setNotice(event.message)
          break
        case 'steer-queued':
          break
        case 'steer-applied':
          setPendingSteers((prev) => {
            const idx = prev.indexOf(event.text)
            if (idx < 0) return prev
            return [...prev.slice(0, idx), ...prev.slice(idx + 1)]
          })
          setNotice((prev) => (prev === '已加入实时纠偏队列，将在下一步推理前生效' ? null : prev))
          setEntries((prev) => [
            ...prev,
            {
              kind: 'user',
              id: nextViewId('steer'),
              turnId: event.turnId,
              text: `${LIVE_STEER_PREFIX} ${event.text}`,
            },
          ])
          break
        case 'steer-dropped':
          setPendingSteers([])
          if (event.texts.length > 0 && event.reason !== 'aborted') {
            setNotice('本轮已结束，尚未生效的实时纠偏指令已跳过，请直接发起新一轮对话')
          }
          break
        case 'request': {
          // 新的 provider 请求开始（含上下文溢出压缩重试），清理可能残留在旧尝试中的虚影
          clearAllStreamingGhosts()
          modelByTurnRef.current.set(event.turnId, event.model)
          const ep = episodeByTurnRef.current.get(event.turnId)
          if (ep !== undefined) {
            setEpisodeModels((prev) => ({ ...prev, [ep]: event.model }))
          }
          setDiagnostics((prev) => ({
            ...prev,
            request: {
              provider: event.provider,
              model: event.model,
              estimatedTokens: event.estimatedTokens,
              contextWindow: event.contextWindow,
            },
          }))
          break
        }
        case 'compaction':
          clearAllStreamingGhosts()
          setDiagnostics((prev) => ({
            ...prev,
            compactionCount: prev.compactionCount + 1,
            lastCompactionTokens: event.tokensAfter,
          }))
          break
        case 'context-snapshot':
          break
        case 'turn-finished': {
          setActiveTurnId(null)
          clearAllStreamingGhosts()
          if (event.stopReason === 'max_duration') {
            setEntries((prev) => [
              ...prev,
              {
                kind: 'error',
                id: nextViewId('error'),
                turnId: event.turnId,
                message: stopMessage(session.events(), event.turnId, '生成超时，已停止'),
                retryable: true,
              },
            ])
            setRecords((prev) =>
              closeRunningRecords(prev, '本轮已达到运行时长上限，该工具调用未完成'),
            )
          }
          setLastStopReason(event.stopReason ?? 'completed')
          const finishedEp = episodeByTurnRef.current.get(event.turnId)
          if (
            finishedEp !== undefined &&
            event.stopReason !== 'max_duration' &&
            event.stopReason !== 'loop_detected' &&
            event.stopReason !== 'error'
          ) {
            setLastCompletedTurn({ turnId: event.turnId, episode: finishedEp })
          }

          setPendingSteers([])
          break
        }
      }
    },
    [clearAllStreamingGhosts, finalizeStream, finalizeThinking, syncStreamingGhosts, session],
  )

  const bufferRef = useRef<ReturnType<typeof createFrameBuffer> | null>(null)
  useEffect(
    () => () => {
      bufferRef.current?.cancel()
      bufferRef.current = null
    },
    [],
  )

  const consume = useCallback(
    async (stream: AsyncIterable<HarnessEvent>): Promise<void> => {
      stopRequestedRef.current = false
      busyRef.current = true
      setBusy(true)
      const buffer = createFrameBuffer(applyEvent)
      bufferRef.current = buffer
      try {
        for await (const event of stream) {
          if (bufferRef.current !== buffer) break
          buffer.push(event)
          // 虚影回归按每次异步让出检查阶段快照，jsdom 没有真实绘制帧。
          if (import.meta.env.MODE === 'test' && event.kind === 'tool-call-args-delta')
            buffer.flush()
        }
      } catch (error) {
        buffer.flush()
        setEntries((prev) => [
          ...prev,
          {
            kind: 'error',
            id: nextViewId('error'),
            message: error instanceof Error ? error.message : String(error),
            retryable: false,
          },
        ])
      } finally {
        buffer.flush()
        bufferRef.current = null
        clearAllStreamingGhosts()
        finalizeThinking()
        finalizeStream()
        approvalResolverRef.current = null
        setPendingApproval(null)
        setPendingSteers([])
        stopRequestedRef.current = false
        busyRef.current = false
        setBusy(false)
        setActiveTurnId(null)
        if (pendingDepsRef.current) {
          depsRef.current = pendingDepsRef.current
          pendingDepsRef.current = null
          harnessRef.current = buildHarnessInstance()
        }
        setCanRetry(harnessRef.current?.canRetry() ?? false)
      }
    },
    [applyEvent, buildHarnessInstance, clearAllStreamingGhosts, finalizeStream, finalizeThinking],
  )

  const ensureSendLock = useCallback(() => {
    const owned = lock.snapshot().owned || lock.tryAcquire()
    setLocked(!owned)
    if (!owned) setNotice('另一个标签页正在使用当前画布,本轮输入未发送')
    return owned
  }, [lock])

  const send = useCallback(
    async (
      raw: string,
      images: readonly import('../../shared/agent-runtime').AgentImage[] = [],
      onStarted?: () => void,
    ): Promise<void> => {
      if (busyRef.current) {
        setNotice('上一轮仍在执行，本轮输入未发送')
        return
      }
      if (!sessionActive.current || !ensureSendLock()) return
      const text = normalizeUserInput(raw)
      if (text === '' && images.length === 0) return
      if (preparingRef.current) {
        setNotice('上一轮附件仍在处理，请稍候')
        return
      }
      preparingRef.current = true
      try {
        let outboundText = text
        if (imageMode === 'local' && images.length > 0) {
          // 文本模型读图:本地转成 image_context;图片仍保留给 UI/session,
          // provider adapter 根据 imageSupport=false 不发送 image block。
          setPreparing(true)
          setNotice('正在本地解析图片与提取文字…')
          const context = await describeAgentImages(images)
          // 读图耗时可能长于一次租约，开始写会话前再次确认所有权。
          if (!sessionActive.current || !ensureSendLock()) return
          setPreparing(false)
          outboundText = [text, context].filter((part) => part !== '').join('\n\n')
        }
        setNotice(null)
        const harness = harnessRef.current ?? (harnessRef.current = buildHarnessInstance())
        onStartedRef.current = onStarted
        await consume(harness.send(outboundText, { images }))
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error))
      } finally {
        onStartedRef.current = undefined
        preparingRef.current = false
        setPreparing(false)
      }
    },
    [buildHarnessInstance, consume, ensureSendLock, imageMode],
  )

  const retry = useCallback(async (): Promise<void> => {
    const harness = harnessRef.current
    if (!sessionActive.current || harness === null || busyRef.current || preparingRef.current)
      return
    if (!lock.snapshot().owned && !lock.tryAcquire()) {
      setLocked(true)
      setNotice('另一个标签页正在使用当前画布,无法重试')
      return
    }
    setLocked(false)
    const stream = harness.retry()
    if (stream === null) {
      setCanRetry(false)
      return
    }
    setNotice(null)
    await consume(stream)
  }, [consume, lock])

  const steer = useCallback((raw: string): boolean => {
    const text = normalizeUserInput(raw)
    if (text === '' || !busyRef.current) return false
    const accepted = harnessRef.current?.steer(text) ?? false
    if (accepted) {
      setPendingSteers((prev) => [...prev, text])
      setNotice('已加入实时纠偏队列，将在下一步推理前生效')
    } else {
      setNotice('当前运行模式暂不支持运行中实时纠偏，可等待本轮结束或点击停止')
    }
    return accepted
  }, [])

  const stop = useCallback(() => {
    bufferRef.current?.flush()
    stopRequestedRef.current = true
    approvalResolverRef.current?.({ approved: false, reason: '用户已停止本轮执行' })
    approvalResolverRef.current = null
    setPendingApproval(null)
    clearAllStreamingGhosts()
    setPendingSteers([])
    harnessRef.current?.stop()
  }, [clearAllStreamingGhosts])

  const approvePendingTool = useCallback(() => {
    approvalResolverRef.current?.({ approved: true })
  }, [])

  const rejectPendingTool = useCallback((reason?: string) => {
    approvalResolverRef.current?.({
      approved: false,
      ...(reason === undefined ? {} : { reason }),
    })
  }, [])

  return useMemo(
    () => ({
      entries,
      records,
      episodes,
      episodePrompts,
      episodeModels,
      busy,
      preparing,
      activeTurnId,
      lastCompletedTurn,
      send,
      steer,
      pendingSteers,
      lastStopReason,
      retry,
      stop,
      canRetry,
      notice,
      diagnostics,
      pendingApproval,
      approvePendingTool,
      rejectPendingTool,
      streamingGhosts,
      locked,
    }),
    [
      entries,
      records,
      episodes,
      episodePrompts,
      episodeModels,
      busy,
      preparing,
      activeTurnId,
      lastCompletedTurn,
      send,
      steer,
      pendingSteers,
      lastStopReason,
      retry,
      stop,
      canRetry,
      notice,
      diagnostics,
      pendingApproval,
      approvePendingTool,
      rejectPendingTool,
      streamingGhosts,
      locked,
    ],
  )
}
