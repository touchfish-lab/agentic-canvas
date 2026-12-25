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
import type { CanvasWriteMode } from '../runtime/providers/types'
import { AgentSession } from '../session/session'
import {
  clearRemoteAgentEvents,
  fetchRemoteAgentEvents,
  syncRemoteAgentEvents,
} from '../session/remote'
import {
  agentSessionStorageKey,
  saveSessionEvents,
  trimSessionEventsToLimit,
} from '../session/storage'
import type { AgentSessionEvent } from '../session/types'
import { CanvasAgentLock, getTabOwner } from '../session/canvasLock'
import { describeAgentImages } from '../../canvas/visual/attachments'
import {
  appliedTransactions,
  collectInstructionCreatedIds,
  retryOutputs,
  retrySelection,
  stopMessage,
} from '../session/interruption'
import { SessionRecorder } from '../session/recorder'
import { buildSessionHistory } from '../session/history'
import { closeRunningRecords, deriveSessionView } from './sessionView'
import { TurnDrafts } from './turnDrafts'
import { deriveSessionDiagnostics, type SessionDiagnostics } from '../session/diagnostics'
import { resolveActiveTransactions } from '../../canvas/attribution'
import { onCanvasObservation } from '../../canvas/events'
import { isReadOnlyToolName } from '../../tools/read-only'
import type { CanvasDocument } from '../../shared/element'
import type { AttributedTransaction } from '../../shared/transaction'
import type {
  PlannedChanges,
  ToolCall,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../../shared/tool-protocol'
import type { HarnessEvent, HarnessStopReason } from '../harness/types'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry, PendingToolApproval } from './types'

/** 组装层与 useAgentHarness 之间的内部桥接符号，保留对 AgentPanelDeps 浅拷贝的透传且不修改公开协议类型。 */
export const ASSEMBLY_BRIDGE = Symbol('ac.assemblyBridge')

export interface AssemblyBridge {
  readonly writeMode: CanvasWriteMode
  readonly getDocument: () => CanvasDocument
  readonly getTransactions: () => readonly AttributedTransaction[]
  readonly bindReplayedTempId: (episode: string, tempId: string, realId: string) => void
  readonly setRetryDraftIdsProvider: (provider: (() => readonly string[]) | undefined) => void
  readonly dispose: () => void
}

export type BridgedAgentPanelDeps = AgentPanelDeps & {
  readonly [ASSEMBLY_BRIDGE]?: AssemblyBridge
}

export function getAssemblyBridge(deps: AgentPanelDeps): AssemblyBridge | undefined {
  return (deps as BridgedAgentPanelDeps)[ASSEMBLY_BRIDGE]
}

const INPUT_SUMMARY_LIMIT = 120
type ApprovalDecision = { approved: boolean; reason?: string }

function computeRevertedEpisodesFromTransactions(
  transactions: readonly AttributedTransaction[] | undefined,
): ReadonlySet<string> | undefined {
  if (transactions === undefined || transactions.length === 0) return undefined
  const active = resolveActiveTransactions(transactions)
  const activeTxIds = new Set(active.map((tx) => tx.id))
  const totalByEp = new Map<string, number>()
  const activeByEp = new Map<string, number>()
  for (const tx of transactions) {
    if (tx.reverts !== undefined && tx.reverts.length > 0) continue
    totalByEp.set(tx.episode, (totalByEp.get(tx.episode) ?? 0) + 1)
    if (activeTxIds.has(tx.id)) {
      activeByEp.set(tx.episode, (activeByEp.get(tx.episode) ?? 0) + 1)
    }
  }
  const reverted = new Set<string>()
  for (const [ep, total] of totalByEp.entries()) {
    if (total > 0 && (activeByEp.get(ep) ?? 0) === 0) reverted.add(ep)
  }
  return reverted
}

/** 混合重试批次仅对 remaining 试算前，先检查原完整参数内部是否存在重复标识，避免被过滤掩盖。 */
function findMixedBatchDuplicateError(call: ToolCall): ToolExecutionFailure | null {
  if (call.toolName === 'create_elements' && Array.isArray(call.input.elements)) {
    const seen = new Set<string>()
    for (let i = 0; i < call.input.elements.length; i += 1) {
      const item = call.input.elements[i] as Record<string, unknown> | null | undefined
      const tempId = item && typeof item === 'object' ? item.tempId : undefined
      if (typeof tempId === 'string' && tempId.trim() !== '') {
        if (seen.has(tempId)) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            path: `/elements/${i}/tempId`,
            message: `tempId '${tempId}' 重复`,
          }
        }
        seen.add(tempId)
      }
    }
  } else if (call.toolName === 'update_elements' && Array.isArray(call.input.updates)) {
    const seen = new Set<string>()
    for (let i = 0; i < call.input.updates.length; i += 1) {
      const item = call.input.updates[i] as Record<string, unknown> | null | undefined
      const elementId = item && typeof item === 'object' ? item.elementId : undefined
      if (typeof elementId === 'string' && elementId.trim() !== '') {
        if (seen.has(elementId)) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            path: `/updates/${i}/elementId`,
            message: `elementId '${elementId}' 重复`,
          }
        }
        seen.add(elementId)
      }
    }
  } else if (call.toolName === 'delete_elements' && Array.isArray(call.input.elementIds)) {
    const seen = new Set<string>()
    for (let i = 0; i < call.input.elementIds.length; i += 1) {
      const id = call.input.elementIds[i]
      if (typeof id === 'string' && id.trim() !== '') {
        if (seen.has(id)) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'invalid_params',
            path: `/elementIds/${i}`,
            message: `元素 ID '${id}' 重复`,
          }
        }
        seen.add(id)
      }
    }
  }
  return null
}

/** 将 remaining 试算报错的 JSON Pointer 下标映射回原始完整调用中的位置。 */
function remapRemainingErrorPath(
  originalCall: ToolCall,
  remainingCall: ToolCall,
  error: ToolExecutionFailure,
): ToolExecutionFailure {
  if (error.path === undefined) return error
  const match = /^\/(elements|updates|elementIds)\/(\d+)(.*)$/.exec(error.path)
  if (match === null) return error
  const key = match[1]!
  const remIndex = Number(match[2])
  const suffix = match[3] ?? ''
  const origList = originalCall.input[key]
  const remList = remainingCall.input[key]
  if (!Array.isArray(origList) || !Array.isArray(remList) || remIndex >= remList.length) {
    return error
  }
  const indexMap: number[] = []
  let origCursor = 0
  for (const remItem of remList) {
    while (origCursor < origList.length && origList[origCursor] !== remItem) {
      origCursor += 1
    }
    if (origCursor >= origList.length) return error
    indexMap.push(origCursor)
    origCursor += 1
  }
  const mappedIndex = indexMap[remIndex]
  if (mappedIndex === undefined || mappedIndex === remIndex) return error
  return { ...error, path: `/${key}/${mappedIndex}${suffix}` }
}

function findLatestNonSteerUser(events: readonly AgentSessionEvent[]) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!
    if (event.kind === 'user' && event.isSteer !== true) return event
  }
  return undefined
}

function resolveWriteModeConflict(
  events: readonly AgentSessionEvent[],
  currentWriteMode: CanvasWriteMode | undefined,
): string | null {
  if (currentWriteMode !== 'ask') return null
  let instructionStart = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!
    if (event.kind === 'user' && event.isSteer !== true) {
      instructionStart = index
      break
    }
  }
  if (instructionStart < 0) return null
  const instructionUser = events[instructionStart]!
  if (instructionUser.kind === 'user' && instructionUser.writeMode === 'edit') {
    return '原指令在「Agent 编辑」模式下发起，当前处于「Ask 只读」模式；请先切换为「Agent 编辑」后再点重试。'
  }
  for (let index = instructionStart + 1; index < events.length; index += 1) {
    const event = events[index]!
    if (event.kind === 'tool-call' && !isReadOnlyToolName(event.call.toolName)) {
      return '原指令包含画布编辑操作，当前处于「Ask 只读」模式；请先切换为「Agent 编辑」后再点重试。'
    }
  }
  return null
}

function mergeRemoteAndLocalEvents(
  remoteEvents: readonly AgentSessionEvent[],
  localEvents: readonly AgentSessionEvent[],
): AgentSessionEvent[] {
  const seen = new Set<string>()
  const merged: AgentSessionEvent[] = []
  for (const event of remoteEvents) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    merged.push(event)
  }
  for (const event of localEvents) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    merged.push(event)
  }
  return trimSessionEventsToLimit(merged)
}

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
  readonly writeMode?: CanvasWriteMode
  /** 是否启用远端会话水合与持久化同步（单测环境默认关闭，测试远端水合竞态时可显式开启） */
  readonly enableRemoteSync?: boolean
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
  /** 同一用户指令及其重试尝试关联的全部 episode 列表，供按指令整组撤回使用 */
  readonly instructionEpisodes?: Readonly<Record<string, readonly string[]>>
  readonly busy: boolean
  readonly preparing?: boolean
  /** 当前正在执行中的轮次 ID（由 turn-started 写入、轮次结束时清空；重试轮不追加 user 消息时据此精确识别活跃轮） */
  readonly activeTurnId?: string | null
  /** 当前正在执行中的 episode ID（供画布切换确认弹窗统计与定向撤回使用） */
  readonly activeEpisode?: string | null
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
  /** 在画布切换或重置 store 前同步中止当前轮次并补录已提交事务到会话日志 */
  readonly detachForSwitch?: (reason?: string) => void
  readonly canRetry: boolean
  /** 本轮被用户停止等需要提示一次的状态;下一次发送/重试时清除 */
  readonly notice: string | null
  readonly diagnostics: SessionDiagnostics
  /** 批量删除保护挂起时待用户确认的工具调用 */
  readonly pendingApproval: PendingToolApproval | null
  readonly approvePendingTool: () => void
  readonly rejectPendingTool: (reason?: string) => void
  /** 流式工具参数到达期间的乐观预览列表（只读，不写入 CanvasStore） */
  readonly streamingGhosts: readonly StreamingGhostElement[]
  /** 另一个标签页持有当前画布的 Agent 写入锁 */
  readonly locked: boolean
}

export function useAgentHarness(
  deps: AgentPanelDeps,
  canvasId?: string,
  optionsOrImageMode: 'native' | 'local' | UseAgentHarnessOptions = {},
): UseAgentHarnessResult {
  const targetCanvasId = canvasId ?? 'default'
  const imageMode: 'native' | 'local' =
    typeof optionsOrImageMode === 'string'
      ? optionsOrImageMode
      : (optionsOrImageMode.imageMode ?? 'native')
  const explicitWriteMode: CanvasWriteMode | undefined =
    typeof optionsOrImageMode === 'string' ? undefined : optionsOrImageMode.writeMode
  const enableRemoteSync: boolean =
    typeof optionsOrImageMode === 'string'
      ? import.meta.env.MODE !== 'test'
      : (optionsOrImageMode.enableRemoteSync ?? import.meta.env.MODE !== 'test')

  // owner 存在 sessionStorage:StrictMode 两次初始化/刷新后仍是同一标签页身份,
  // 因此同步 tryAcquire 不会锁定当前标签页。
  const [lockState] = useState(() => {
    const lock = new CanvasAgentLock(
      targetCanvasId,
      window.localStorage,
      Date.now,
      undefined,
      getTabOwner(),
    )
    return { lock, owned: lock.tryAcquire() }
  })
  const lock = lockState.lock
  const [locked, setLocked] = useState(!lockState.owned)
  const [session, setSession] = useState(() => {
    const restored = new AgentSession(targetCanvasId)
    if (lockState.owned) restored.recoverInterruptedTurns()
    return restored
  })
  const sessionRef = useRef(session)
  const wasLockOwnedRef = useRef(lockState.owned)
  const remoteHydrationDoneRef = useRef(!enableRemoteSync || session.events().length > 0)
  const pendingRemotePrefixRef = useRef<readonly AgentSessionEvent[] | null>(null)
  const busyRef = useRef(false)
  const activeRunIdRef = useRef(0)
  const writeModeRef = useRef<CanvasWriteMode | undefined>(explicitWriteMode)
  const initialLastUser = findLatestNonSteerUser(session.events())
  const lastInstructionTurnIdRef = useRef<string | null>(initialLastUser?.turnId ?? null)
  const lastInstructionPromptRef = useRef<string | null>(initialLastUser?.text ?? null)

  useLayoutEffect(() => {
    sessionRef.current = session
  }, [session])

  useLayoutEffect(() => {
    writeModeRef.current = explicitWriteMode
  }, [explicitWriteMode])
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
  const [instructionEpisodes, setInstructionEpisodes] = useState<
    Readonly<Record<string, readonly string[]>>
  >(initialView.instructionEpisodes)
  const [remoteRestoredVersion, setRemoteRestoredVersion] = useState(0)

  const syncViewFromSession = useCallback((target: AgentSession) => {
    const restoredView = deriveSessionView(target.events())
    setEntries(restoredView.entries)
    setRecords(restoredView.records)
    setEpisodes(restoredView.episodes)
    setEpisodePrompts(restoredView.episodePrompts)
    setEpisodeModels(restoredView.episodeModels)
    setInstructionEpisodes(restoredView.instructionEpisodes)
    setDiagnostics(deriveSessionDiagnostics(target.events()))
  }, [])

  const reloadSessionFromStorage = useCallback(
    (recoverInterrupted: boolean) => {
      if (busyRef.current) return
      const fresh = new AgentSession(targetCanvasId)
      if (recoverInterrupted) fresh.recoverInterruptedTurns()
      sessionRef.current = fresh
      setSession(fresh)
      syncViewFromSession(fresh)
      const latestUser = findLatestNonSteerUser(fresh.events())
      lastInstructionTurnIdRef.current = latestUser?.turnId ?? null
      lastInstructionPromptRef.current = latestUser?.text ?? null
    },
    [syncViewFromSession, targetCanvasId],
  )

  useEffect(() => {
    if (!enableRemoteSync) return
    session.setPersistenceHooks({
      onFlush: (id, events) => {
        // 首次远端水合尚未返回时暂不推写，防止空白本地会话覆盖服务端既有历史。
        if (!remoteHydrationDoneRef.current) return
        const remotePrefix = pendingRemotePrefixRef.current
        if (remotePrefix !== null) {
          // 远端历史在本轮执行期间到达：每次 flush 均将远端前缀与本轮最新事件合并写回本地与远端，防止被内存旧快照冲刷。
          const merged = mergeRemoteAndLocalEvents(remotePrefix, events)
          saveSessionEvents(id, merged, window.localStorage)
          void syncRemoteAgentEvents(id, merged)
          return
        }
        void syncRemoteAgentEvents(id, events)
      },
      onClear: (id) => {
        remoteHydrationDoneRef.current = true
        pendingRemotePrefixRef.current = null
        void clearRemoteAgentEvents(id)
      },
    })

    let cancelled = false
    if (session.events().length > 0) {
      remoteHydrationDoneRef.current = true
      const existing = session.events()
      const remotePrefix = pendingRemotePrefixRef.current
      const toSync =
        remotePrefix !== null ? mergeRemoteAndLocalEvents(remotePrefix, existing) : existing
      if (remotePrefix !== null) {
        saveSessionEvents(targetCanvasId, toSync, window.localStorage)
      }
      void syncRemoteAgentEvents(targetCanvasId, toSync)
    } else if (!remoteHydrationDoneRef.current) {
      void fetchRemoteAgentEvents(targetCanvasId).then((remoteEvents) => {
        if (cancelled) return
        remoteHydrationDoneRef.current = true
        const currentSession = sessionRef.current
        const localEvents = currentSession.events()
        if (remoteEvents !== null && remoteEvents.length > 0) {
          if (localEvents.length === 0) {
            if (!currentSession.hydrateRemoteEvents(remoteEvents)) return
            if (lock.snapshot().owned) currentSession.recoverInterruptedTurns()
            setRemoteRestoredVersion((version) => version + 1)
            syncViewFromSession(currentSession)
            const latestUser = findLatestNonSteerUser(currentSession.events())
            lastInstructionTurnIdRef.current = latestUser?.turnId ?? null
            lastInstructionPromptRef.current = latestUser?.text ?? null
            return
          }
          // 远端返回前用户已发出新消息：保留远端历史在前、拼接本地新增事件在后并双向同步。
          const merged = mergeRemoteAndLocalEvents(remoteEvents, localEvents)
          saveSessionEvents(targetCanvasId, merged, window.localStorage)
          void syncRemoteAgentEvents(targetCanvasId, merged)
          if (busyRef.current) {
            pendingRemotePrefixRef.current = remoteEvents
          } else {
            pendingRemotePrefixRef.current = null
            reloadSessionFromStorage(lock.snapshot().owned)
          }
          return
        }
        if (localEvents.length > 0) {
          void syncRemoteAgentEvents(targetCanvasId, localEvents)
        }
      })
    }

    return () => {
      cancelled = true
      const remotePrefix = pendingRemotePrefixRef.current
      if (remotePrefix !== null) {
        const currentEvents = session.events()
        const merged = mergeRemoteAndLocalEvents(remotePrefix, currentEvents)
        saveSessionEvents(targetCanvasId, merged, window.localStorage)
      }
      session.setPersistenceHooks(undefined)
    }
  }, [
    enableRemoteSync,
    lock,
    reloadSessionFromStorage,
    session,
    syncViewFromSession,
    targetCanvasId,
  ])
  const [busy, setBusy] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const [activeEpisode, setActiveEpisode] = useState<string | null>(null)
  const [lastCompletedTurn, setLastCompletedTurn] = useState<CompletedTurnInfo | null>(null)
  const [canRetry, setCanRetry] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingApproval, setPendingApproval] = useState<PendingToolApproval | null>(null)
  const [streamingGhosts, setStreamingGhosts] = useState<readonly StreamingGhostElement[]>([])
  const [pendingSteers, setPendingSteers] = useState<readonly string[]>([])
  const [lastStopReason, setLastStopReason] = useState<HarnessStopReason | null>(null)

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
    const bridge = getAssemblyBridge(currentDeps)
    const resolveEffectiveWriteMode = (): CanvasWriteMode | undefined =>
      writeModeRef.current ?? getAssemblyBridge(depsRef.current)?.writeMode
    let replay: ReturnType<typeof retryOutputs> | undefined
    let activeReplayEpisode = ''
    const drafts = new TurnDrafts()
    let decidedCall: string | undefined
    let selectedEdges: ReadonlyMap<string, string> = new Map()
    let selected: ReadonlyMap<string, string> = new Map()
    let missingOriginalSelection = false

    bridge?.setRetryDraftIdsProvider(() => {
      const liveBridge = getAssemblyBridge(depsRef.current)
      const doc = liveBridge?.getDocument()
      const reverted = computeRevertedEpisodesFromTransactions(liveBridge?.getTransactions())
      return collectInstructionCreatedIds(sessionRef.current.events(), {
        ...(doc === undefined ? {} : { document: doc }),
        ...(reverted === undefined ? {} : { revertedEpisodes: reverted }),
      })
    })

    const recorder = new SessionRecorder(
      session,
      currentDeps.selectionLabels ? () => [...selected.keys()] : undefined,
      resolveEffectiveWriteMode,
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
      activeReplayEpisode = episode
      const prior = replay?.(call)
      let effectiveCall = call
      let deferredMixedReplay: ReturnType<NonNullable<typeof replay>> | undefined
      if (prior) {
        if (!prior.commitItems) return prior.result
        if (!prior.remaining) {
          prior.commitItems()
          return prior.result
        }
        // 混合批次：先检查原始批次内部的重复标识，再仅对未执行的 remaining 执行 dryRun 避免与画布自身坐标冲突。
        if (!currentDeps.dryRunTool) {
          return {
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'execution_failed',
            message: '无法预检完整重试批次，请只提交尚未执行的项',
          }
        }
        const duplicateIssue = findMixedBatchDuplicateError(call)
        if (duplicateIssue !== null) return duplicateIssue
        if (prior.remaining.toolName === 'delete_elements') {
          effectiveCall = prior.remaining
          deferredMixedReplay = prior
        } else {
          const dry = await currentDeps.dryRunTool(prior.remaining, episode)
          if (stopped() || !lock.snapshot().owned) return cancelled()
          if (dry.kind === 'error') {
            return remapRemainingErrorPath(call, prior.remaining, dry.error)
          }
          const fresh = await drafts.execute(currentDeps, prior.remaining, episode, null, signal)
          if (!fresh.ok) return fresh
          prior.commitItems()
          const mergedAffectedIds = [...new Set([...prior.replayedIds, ...fresh.affectedIds])]
          return {
            ...fresh,
            affectedIds: mergedAffectedIds,
            output: {
              ...(typeof fresh.output === 'object' && fresh.output !== null ? fresh.output : {}),
              replayedIds: prior.replayedIds,
              remaining: prior.remaining,
            },
          }
        }
      }
      let plan: PlannedChanges | null = null
      if (effectiveCall.toolName === 'delete_elements') {
        if (currentDeps.dryRunTool !== undefined) {
          const dry = await currentDeps.dryRunTool(effectiveCall, episode)
          // await 期间用户可能已点击停止：绝不继续弹出孤立确认导致 busy 永久挂起
          if (stopped()) return cancelled()
          if (dry.kind === 'error') {
            return deferredMixedReplay?.remaining
              ? remapRemainingErrorPath(call, deferredMixedReplay.remaining, dry.error)
              : dry.error
          }
          plan = dry.plan
        } else if (
          missingOriginalSelection ||
          selected.size ||
          selectedEdges.size ||
          shouldRequireDestructiveDeleteConfirm(effectiveCall)
        ) {
          const ids = extractDeleteTargetIds(effectiveCall)
          plan = {
            toolName: effectiveCall.toolName,
            callId: effectiveCall.callId,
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
          (protectedTargets || drafts.requiresApproval(currentDeps, effectiveCall, episode, plan))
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
              call: effectiveCall,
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
          if (protectedTargets) decidedCall = effectiveCall.callId
          approvalResolverRef.current = null
          setPendingApproval(null)
          if (stopped()) return cancelled()
          if (decision.approved && currentDeps.dryRunTool) {
            // 审批期间可能出现协作写入，不能将授权扩展到新出现的级联边。
            const fresh = await currentDeps.dryRunTool(effectiveCall, episode)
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
                toolName: effectiveCall.toolName,
                callId: effectiveCall.callId,
                code: 'execution_failed',
                message:
                  '删除范围或画布状态已改变，未执行删除。请保留原件，重新核对选区和删除范围后再提交。',
              }
            }
          }
          if (!decision.approved) {
            return {
              ok: false,
              toolName: effectiveCall.toolName,
              callId: effectiveCall.callId,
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
      const executed = await drafts.execute(currentDeps, effectiveCall, episode, plan, signal)
      if (deferredMixedReplay !== undefined && executed.ok) {
        deferredMixedReplay.commitItems?.()
        const mergedAffectedIds = [
          ...new Set([...deferredMixedReplay.replayedIds, ...executed.affectedIds]),
        ]
        return {
          ...executed,
          affectedIds: mergedAffectedIds,
          output: {
            ...(typeof executed.output === 'object' && executed.output !== null
              ? executed.output
              : {}),
            replayedIds: deferredMixedReplay.replayedIds,
            ...(deferredMixedReplay.remaining === undefined
              ? {}
              : { remaining: deferredMixedReplay.remaining }),
          },
        }
      }
      return executed
    }

    const lastUser = findLatestNonSteerUser(session.events())
    const effectiveWriteMode = resolveEffectiveWriteMode()
    return new AgentHarness({
      runtime: currentDeps.runtime,
      localPlan: currentDeps.localPlan,
      flowReceipt: currentDeps.flowReceipt,
      editReceipt: currentDeps.editReceipt,
      approvalResolved: (callId) => decidedCall === callId,
      executeTool: executeWithDeleteGuard,
      ...(effectiveWriteMode === undefined ? {} : { writeMode: effectiveWriteMode }),
      ...(lastUser === undefined
        ? {}
        : {
            initialLastInput: {
              text: lastUser.text,
              mentionedIds: lastUser.mentionedIds,
              ...(lastUser.images === undefined ? {} : { images: lastUser.images }),
              ...(lastUser.writeMode === undefined ? {} : { writeMode: lastUser.writeMode }),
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
            if (previous) {
              const liveBridge = getAssemblyBridge(depsRef.current)
              const doc = liveBridge?.getDocument()
              const reverted = computeRevertedEpisodesFromTransactions(
                liveBridge?.getTransactions(),
              )
              const survivingDrafts = collectInstructionCreatedIds(previous, {
                ...(doc === undefined ? {} : { document: doc }),
                ...(reverted === undefined ? {} : { revertedEpisodes: reverted }),
              })
              if (survivingDrafts.length > 0) drafts.seedDrafts(survivingDrafts)
              replay = retryOutputs(previous, {
                ...(doc === undefined ? {} : { document: doc }),
                ...(reverted === undefined ? {} : { revertedEpisodes: reverted }),
                onReplayedTempId: (tempId, realId) => {
                  if (activeReplayEpisode !== '') {
                    getAssemblyBridge(depsRef.current)?.bindReplayedTempId(
                      activeReplayEpisode,
                      tempId,
                      realId,
                    )
                  }
                },
              })
            } else {
              replay = undefined
            }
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
  }, [deps, buildHarnessInstance, remoteRestoredVersion])

  // 在持久化钩子和锁释放前同步结束旧会话，防止快速切回时加载到悬空轮次。
  useLayoutEffect(() => {
    sessionActive.current = true
    return () => {
      sessionActive.current = false
      activeRunIdRef.current += 1
      if (!busyRef.current) return
      const bridge = getAssemblyBridge(depsRef.current)
      recorderRef.current?.detach('切换画布，生成已中断', {
        storeTransactions: bridge?.getTransactions(),
      })
      harnessRef.current?.stop()
      busyRef.current = false
    }
  }, [session])

  // 组件卸载/切换画布时停止旧 turn,避免不可见会话继续写 memory；不销毁跨画布共享的 OCR worker。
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
        cleanupTimerRef.current = null
      }, 0)
    }
  }, [session])

  // 监听跨标签页 localStorage 变更：空闲时同步最新会话记录，避免接管后用旧内存覆盖其他标签页历史。
  useEffect(() => {
    const storageKey = agentSessionStorageKey(targetCanvasId)
    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey || busyRef.current) return
      reloadSessionFromStorage(false)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [reloadSessionFromStorage, targetCanvasId])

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
        wasLockOwnedRef.current = true
        if (!lock.renew()) {
          wasLockOwnedRef.current = false
          setLocked(true)
        }
        return
      }
      // 休眠后续租和审批到期可能同时触发，不把活跃轮次误当成崩溃遗留。
      approvalResolverRef.current?.({ approved: false, reason: '画布租约已失效，未执行删除' })
      if (lock.tryAcquire()) {
        const gainedOwnership = !wasLockOwnedRef.current
        wasLockOwnedRef.current = true
        if (!busyRef.current) {
          if (gainedOwnership) {
            // 接管租约前重新从 localStorage 加载最新会话，避免旧内存快照覆盖另一标签页写入的历史。
            reloadSessionFromStorage(true)
          } else {
            sessionRef.current.recoverInterruptedTurns()
          }
        }
        setLocked(false)
      } else {
        wasLockOwnedRef.current = false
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
  }, [lock, reloadSessionFromStorage])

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
          setActiveEpisode(null)
          setLastCompletedTurn(null)
          if (event.retry !== true) {
            lastInstructionTurnIdRef.current = event.turnId
            if (event.input.trim() !== '') {
              lastInstructionPromptRef.current = event.input
            }
          }
          if (event.input.trim() !== '') {
            promptByTurnRef.current.set(event.turnId, event.input)
          } else if (lastInstructionPromptRef.current !== null) {
            promptByTurnRef.current.set(event.turnId, lastInstructionPromptRef.current)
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
          setActiveEpisode(event.episode)
          episodeByTurnRef.current.set(event.turnId, event.episode)
          setEpisodes((prev) => (prev.includes(event.episode) ? prev : [...prev, event.episode]))
          const prompt =
            promptByTurnRef.current.get(event.turnId) ?? lastInstructionPromptRef.current
          if (prompt !== null && prompt !== undefined && prompt !== '') {
            setEpisodePrompts((prev) => ({ ...prev, [event.episode]: prompt }))
          }
          const model = modelByTurnRef.current.get(event.turnId)
          if (model !== undefined) {
            setEpisodeModels((prev) => ({ ...prev, [event.episode]: model }))
          }
          // 同步更新同一指令的重试 episode 分组表，供按指令整组撤回使用。
          setInstructionEpisodes(deriveSessionView(session.events()).instructionEpisodes)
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
          setActiveEpisode(null)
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
          setActiveEpisode(null)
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
          if (event.reason === 'loop_detected' || event.reason === 'max_steps') {
            setEntries((prev) => [
              ...prev,
              {
                kind: 'error',
                id: nextViewId('error'),
                turnId: event.turnId,
                message: event.message,
                appliedTransactions: appliedTransactions(session.events(), event.turnId),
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
          setActiveEpisode(null)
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
            event.stopReason !== 'max_steps' &&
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
      const runId = (activeRunIdRef.current += 1)
      stopRequestedRef.current = false
      busyRef.current = true
      setBusy(true)
      const buffer = createFrameBuffer(applyEvent)
      bufferRef.current = buffer
      try {
        for await (const event of stream) {
          if (
            !sessionActive.current ||
            activeRunIdRef.current !== runId ||
            bufferRef.current !== buffer
          ) {
            break
          }
          buffer.push(event)
          // 虚影回归按每次异步让出检查阶段快照，jsdom 没有真实绘制帧。
          if (import.meta.env.MODE === 'test' && event.kind === 'tool-call-args-delta')
            buffer.flush()
        }
      } catch (error) {
        if (!sessionActive.current || activeRunIdRef.current !== runId) return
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
        if (activeRunIdRef.current === runId) {
          buffer.flush()
          bufferRef.current = null
          clearAllStreamingGhosts()
          finalizeThinking()
          finalizeStream()
          approvalResolverRef.current = null
          stopRequestedRef.current = false
          busyRef.current = false
          if (sessionActive.current) {
            setPendingApproval(null)
            setPendingSteers([])
            setBusy(false)
            setActiveTurnId(null)
            setActiveEpisode(null)
            if (pendingDepsRef.current) {
              depsRef.current = pendingDepsRef.current
              pendingDepsRef.current = null
              harnessRef.current = buildHarnessInstance()
            }
            if (pendingRemotePrefixRef.current !== null) {
              // 轮次结束后将已合并远端前缀的完整历史重新加载进当前会话实例与界面视图。
              const merged = mergeRemoteAndLocalEvents(
                pendingRemotePrefixRef.current,
                sessionRef.current.events(),
              )
              saveSessionEvents(targetCanvasId, merged, window.localStorage)
              pendingRemotePrefixRef.current = null
              reloadSessionFromStorage(false)
            } else {
              setCanRetry(harnessRef.current?.canRetry() ?? false)
            }
          }
        }
      }
    },
    [
      applyEvent,
      buildHarnessInstance,
      clearAllStreamingGhosts,
      finalizeStream,
      finalizeThinking,
      reloadSessionFromStorage,
      targetCanvasId,
    ],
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
    const currentWriteMode = writeModeRef.current ?? getAssemblyBridge(depsRef.current)?.writeMode
    const modeConflict = resolveWriteModeConflict(sessionRef.current.events(), currentWriteMode)
    if (modeConflict !== null) {
      setNotice(modeConflict)
      return
    }
    if (!lock.snapshot().owned && !lock.tryAcquire()) {
      setLocked(true)
      setNotice('另一个标签页正在使用当前画布,无法重试')
      return
    }
    setLocked(false)
    let stream: AsyncIterable<HarnessEvent> | null
    try {
      stream = harness.retry()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
      return
    }
    if (stream === null) {
      setCanRetry(false)
      return
    }
    setNotice(null)
    await consume(stream)
  }, [consume, lock])

  const detachForSwitch = useCallback(
    (reason = '切换画布，生成已中断') => {
      if (!busyRef.current && !preparingRef.current) {
        sessionRef.current.flush()
        return
      }
      activeRunIdRef.current += 1
      stopRequestedRef.current = true
      bufferRef.current?.cancel()
      bufferRef.current = null
      approvalResolverRef.current?.({ approved: false, reason })
      approvalResolverRef.current = null
      clearAllStreamingGhosts()
      if (busyRef.current) {
        const bridge = getAssemblyBridge(depsRef.current)
        recorderRef.current?.detach(reason, {
          storeTransactions: bridge?.getTransactions(),
        })
        harnessRef.current?.stop()
        busyRef.current = false
      }
      sessionRef.current.flush()
      if (sessionActive.current) {
        if (pendingRemotePrefixRef.current !== null) {
          const merged = mergeRemoteAndLocalEvents(
            pendingRemotePrefixRef.current,
            sessionRef.current.events(),
          )
          saveSessionEvents(targetCanvasId, merged, window.localStorage)
          pendingRemotePrefixRef.current = null
          reloadSessionFromStorage(false)
        } else {
          const nextView = deriveSessionView(sessionRef.current.events())
          setEntries(nextView.entries)
          setRecords(nextView.records)
          setEpisodes(nextView.episodes)
          setEpisodePrompts(nextView.episodePrompts)
          setEpisodeModels(nextView.episodeModels)
          setInstructionEpisodes(nextView.instructionEpisodes)
          harnessRef.current = buildHarnessInstance()
          setCanRetry(harnessRef.current.canRetry())
        }
        setPendingApproval(null)
        setPendingSteers([])
        setBusy(false)
        setActiveTurnId(null)
        setActiveEpisode(null)
        setLastCompletedTurn(null)
      }
    },
    [buildHarnessInstance, clearAllStreamingGhosts, reloadSessionFromStorage, targetCanvasId],
  )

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
      instructionEpisodes,
      busy,
      preparing,
      activeTurnId,
      activeEpisode,
      lastCompletedTurn,
      send,
      steer,
      pendingSteers,
      lastStopReason,
      retry,
      stop,
      detachForSwitch,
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
      instructionEpisodes,
      busy,
      preparing,
      activeTurnId,
      activeEpisode,
      lastCompletedTurn,
      send,
      steer,
      pendingSteers,
      lastStopReason,
      retry,
      stop,
      detachForSwitch,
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
