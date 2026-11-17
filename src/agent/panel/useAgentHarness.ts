/**
 * AgentPanel 与 headless AgentHarness 之间的视图适配层。
 *
 * harness 只产出领域事件;这里把它们翻译成面板的 ChatEntry / ExecutionRecordEntry,
 * 并负责 busy 状态、流式条目和 running 记录的收尾。AgentPanel 不再自己 for-await Runtime。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AgentHarness } from '../harness'
import { AgentSession } from '../session/session'
import { CanvasAgentLock, getTabOwner } from '../session/canvasLock'
import { describeAgentImages } from '../../canvas/visual/attachments'
import { disposeSharedOcrProvider } from '../../canvas/visual/ocr'
import { SessionRecorder } from '../session/recorder'
import { buildSessionHistory } from '../session/history'
import { closeRunningRecords, deriveSessionView } from './sessionView'
import { deriveSessionDiagnostics, type SessionDiagnostics } from '../session/diagnostics'
import { onCanvasObservation } from '../../canvas/events'
import type { HarnessEvent } from '../harness/types'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry } from './types'

const INPUT_SUMMARY_LIMIT = 120

function summarizeInput(input: Readonly<Record<string, unknown>>): string {
  const json = JSON.stringify(input) ?? '{}'
  return json.length > INPUT_SUMMARY_LIMIT ? `${json.slice(0, INPUT_SUMMARY_LIMIT)}…` : json
}

let viewSeq = 0
function nextViewId(prefix: string): string {
  viewSeq += 1
  return `view-${prefix}-${viewSeq}`
}

export interface UseAgentHarnessResult {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
  readonly busy: boolean
  readonly send: (
    text: string,
    images?: readonly import('../../shared/agent-runtime').AgentImage[],
  ) => Promise<void>
  readonly retry: () => Promise<void>
  readonly stop: () => void
  readonly canRetry: boolean
  /** 本轮被用户停止等需要提示一次的状态;下一次发送/重试时清除 */
  readonly notice: string | null
  readonly diagnostics: SessionDiagnostics
  /** 另一个标签页持有当前画布的 Agent 写入锁 */
  readonly locked: boolean
}

export function useAgentHarness(
  deps: AgentPanelDeps,
  canvasId?: string,
  imageMode: 'native' | 'local' = 'native',
): UseAgentHarnessResult {
  // owner 存在 sessionStorage:StrictMode 两次初始化/刷新后仍是同一标签页身份,
  // 因此同步 tryAcquire 不会把自己锁死。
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
  const [busy, setBusy] = useState(false)
  const [canRetry, setCanRetry] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const busyRef = useRef(false)
  const streamIdRef = useRef<string | null>(null)
  const harnessRef = useRef<AgentHarness | null>(null)
  const preparingRef = useRef(false)
  const cleanupTimerRef = useRef<number | null>(null)

  if (harnessRef.current === null) {
    const lastUser = [...session.events()].reverse().find((event) => event.kind === 'user')
    harnessRef.current = new AgentHarness({
      runtime: deps.runtime,
      executeTool: (call, episode) => {
        // 后台标签页 timer 被节流时 lease 可能已过期;每次工具写入前再验一次。
        // StrictMode cleanup 也会短暂释放 lease,所以无其他 owner 时先尝试重取。
        if (!lock.snapshot().owned && !lock.tryAcquire()) {
          return Promise.resolve({
            ok: false,
            toolName: call.toolName,
            callId: call.callId,
            code: 'execution_failed',
            message: '当前标签页已失去画布写入租约,工具未执行',
          })
        }
        setLocked(false)
        return deps.executeTool(call, episode)
      },
      ...(lastUser === undefined
        ? {}
        : {
            initialLastInput: {
              text: lastUser.text,
              ...(lastUser.images === undefined ? {} : { images: lastUser.images }),
            },
          }),
      ...(deps.guardToolCall === undefined ? {} : { guardToolCall: deps.guardToolCall }),
      history: () => buildSessionHistory(session.surfaceEvents()),
      ...(deps.context === undefined ? {} : { context: deps.context }),
      plugins: [new SessionRecorder(session)],
    })
  }

  // 组件卸载/切换画布时停止旧 turn,避免不可见会话继续写 memory。
  // 延迟一拍再 stop:React StrictMode 会 setup → cleanup → setup,
  // 若在 cleanup 同步 stop,开发模式下会把 initialPrompt 的 turn 直接取消。
  useEffect(() => {
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current)
      cleanupTimerRef.current = null
    }
    return () => {
      session.flush()
      cleanupTimerRef.current = window.setTimeout(() => {
        harnessRef.current?.stop()
        void disposeSharedOcrProvider()
        cleanupTimerRef.current = null
      }, 0)
    }
  }, [session])

  useEffect(() => {
    const refreshLock = () => {
      if (lock.snapshot().owned) {
        if (!lock.renew()) setLocked(true)
        return
      }
      if (lock.tryAcquire()) {
        session.recoverInterruptedTurns()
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
          // 重试沿用上一轮输入:视图里已有这条用户消息,不再追加(与 SessionRecorder 一致)
          if (event.retry === true) break
          setEntries((prev) => [
            ...prev,
            {
              kind: 'user',
              id: nextViewId('user'),
              text: event.input,
              ...(event.images === undefined ? {} : { images: event.images }),
            },
          ])
          break
        case 'episode-started':
          setEpisodes((prev) => (prev.includes(event.episode) ? prev : [...prev, event.episode]))
          break
        case 'text-delta':
          if (streamIdRef.current === null) {
            const id = nextViewId('agent')
            streamIdRef.current = id
            setEntries((prev) => [
              ...prev,
              { kind: 'agent-text', id, text: event.text, done: false },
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
        case 'tool-started':
          finalizeStream()
          setRecords((prev) => [
            ...prev,
            {
              callId: event.call.callId,
              toolName: event.call.toolName,
              episode: event.episode,
              inputSummary: summarizeInput(event.call.input),
              status: 'running',
              ...(event.step === undefined ? {} : { step: event.step }),
            },
          ])
          break
        case 'tool-finished':
          setRecords((prev) =>
            prev.map((record) =>
              record.callId === event.call.callId
                ? {
                    ...record,
                    status: event.result.ok ? 'success' : 'failure',
                    result: event.result,
                    ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
                  }
                : record,
            ),
          )
          break
        case 'error':
          setEntries((prev) => [
            ...prev,
            {
              kind: 'error',
              id: nextViewId('error'),
              message: event.error.message,
              retryable: event.error.retryable,
            },
          ])
          break
        case 'turn-failed':
          setEntries((prev) => [
            ...prev,
            {
              kind: 'error',
              id: nextViewId('error'),
              message: event.message,
              retryable: true,
            },
          ])
          setRecords((prev) => closeRunningRecords(prev, '本轮失败,该工具调用没有产生结果'))
          break
        case 'turn-aborted':
          setRecords((prev) => closeRunningRecords(prev, '用户已停止,该工具调用的结果未完成'))
          // 若停止发生在工具结果已回传之后,没有 running 记录可关,靠这里给出可见反馈
          setNotice('本轮已停止,可以重新输入或点重试')
          break
        case 'request':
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
        case 'compaction':
          setDiagnostics((prev) => ({
            ...prev,
            compactionCount: prev.compactionCount + 1,
            lastCompactionTokens: event.tokensAfter,
          }))
          break
        case 'context-snapshot':
        case 'turn-finished':
          break
      }
    },
    [finalizeStream],
  )

  const consume = useCallback(
    async (stream: AsyncIterable<HarnessEvent>): Promise<void> => {
      busyRef.current = true
      setBusy(true)
      try {
        for await (const event of stream) {
          applyEvent(event)
        }
      } catch (error) {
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
        finalizeStream()
        busyRef.current = false
        setBusy(false)
        setCanRetry(harnessRef.current?.canRetry() ?? false)
      }
    },
    [applyEvent, finalizeStream],
  )

  const send = useCallback(
    async (
      raw: string,
      images: readonly import('../../shared/agent-runtime').AgentImage[] = [],
    ): Promise<void> => {
      const harness = harnessRef.current
      if (harness === null || busyRef.current) return
      if (!lock.snapshot().owned && !lock.tryAcquire()) {
        setLocked(true)
        setNotice('另一个标签页正在使用当前画布,本轮输入未发送')
        return
      }
      setLocked(false)
      const text = raw.trim()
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
          setNotice('正在本地解析图片与提取文字…')
          const context = await describeAgentImages(images)
          outboundText = [text, context].filter((part) => part !== '').join('\n\n')
        }
        setNotice(null)
        await consume(harness.send(outboundText, { images }))
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error))
        throw error
      } finally {
        preparingRef.current = false
      }
    },
    [consume, imageMode, lock],
  )

  const retry = useCallback(async (): Promise<void> => {
    const harness = harnessRef.current
    if (harness === null || busyRef.current) return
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

  const stop = useCallback(() => {
    harnessRef.current?.stop()
  }, [])

  return {
    entries,
    records,
    episodes,
    busy,
    send,
    retry,
    stop,
    canRetry,
    notice,
    diagnostics,
    locked,
  }
}
