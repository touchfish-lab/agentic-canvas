/**
 * Agent 对话面板(M1 任务 4.1~4.3,规格 agent-panel)。
 *
 * 当前形态为画布底部的 Agent dock:空状态展示建议,发送后在上方展开消息与执行记录,
 * 收起后只保留输入区,不遮挡画布。
 *
 * 职责与边界:
 * - 输入框 + 消息流:一条用户消息即一条用户指令,发起一轮 converse;
 *   Agent 文本按 text-delta 追加渲染、text-done 定型;
 * - 工具执行循环:收到 tool-call 事件 → 调用注入的 executeTool →
 *   runtime.resume 回传结果 → 继续消费流直到 turn-done(执行是调用方职责);
 * - 执行记录与引用定位(ExecutionLog)、错误展示均在本组件内装配;
 * - 本组件只依赖 shared 接口与注入回调(AgentPanelDeps),对 Runtime 实现、
 *   画布 store 均无感知(规格「Mock 模式装配」)。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import { ExecutionLog } from './ExecutionLog'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry } from './types'
import {
  AlertIcon,
  BotIcon,
  ChevronIcon,
  LayersIcon,
  PaperclipIcon,
  SendIcon,
  SparklesIcon,
} from './icons'

/** 入参摘要长度上限:超出截断展示(完整入参可见于执行历史/后续 devtools) */
const INPUT_SUMMARY_LIMIT = 120

import { AGENT_THREAD_STORAGE_KEY } from './storage'

const THREAD_ENTRY_LIMIT = 200

interface PersistedThread {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
}

function isChatEntry(value: unknown): value is ChatEntry {
  if (value === null || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  if (entry.kind === 'user') return typeof entry.id === 'string' && typeof entry.text === 'string'
  if (entry.kind === 'agent-text') {
    return (
      typeof entry.id === 'string' &&
      typeof entry.text === 'string' &&
      typeof entry.done === 'boolean'
    )
  }
  if (entry.kind === 'error') {
    return (
      typeof entry.id === 'string' &&
      typeof entry.message === 'string' &&
      typeof entry.retryable === 'boolean'
    )
  }
  return false
}

function isExecutionRecord(value: unknown): value is ExecutionRecordEntry {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.callId === 'string' &&
    typeof record.toolName === 'string' &&
    typeof record.episode === 'string' &&
    typeof record.inputSummary === 'string' &&
    (record.status === 'success' || record.status === 'failure')
  )
}

function loadPersistedThread(): PersistedThread | null {
  try {
    const raw = window.localStorage.getItem(AGENT_THREAD_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedThread>
    if (
      !Array.isArray(parsed.entries) ||
      !Array.isArray(parsed.records) ||
      !Array.isArray(parsed.episodes)
    ) {
      return null
    }
    const entries = parsed.entries
      .filter(isChatEntry)
      .map((entry) =>
        entry.kind === 'agent-text' && !entry.done ? { ...entry, done: true } : entry,
      )
      .slice(-THREAD_ENTRY_LIMIT)
    const records = parsed.records.filter(isExecutionRecord).slice(-THREAD_ENTRY_LIMIT)
    const episodes = parsed.episodes.filter(
      (episode): episode is string => typeof episode === 'string',
    )
    return { entries, records, episodes }
  } catch {
    return null
  }
}

/** 入参摘要:序列化后截断,失败兜底为空对象展示 */
function summarizeInput(input: Readonly<Record<string, unknown>>): string {
  const json = JSON.stringify(input) ?? '{}'
  return json.length > INPUT_SUMMARY_LIMIT ? `${json.slice(0, INPUT_SUMMARY_LIMIT)}…` : json
}

/** 视图条目 ID:组件实例外单调自增即可保证唯一(仅用作 React key) */
let viewSeq = 0
const nextViewId = (prefix: string): string => `view-${prefix}-${(viewSeq += 1)}`

interface Suggestion {
  readonly title: string
  readonly prompt: string
  readonly icon: typeof SparklesIcon
}

const SUGGESTIONS: readonly Suggestion[] = [
  {
    title: '生成示例流程图',
    prompt: '生成示例流程图',
    icon: SparklesIcon,
  },
  {
    title: '整理当前画布',
    prompt: '整理当前画布',
    icon: LayersIcon,
  },
  {
    title: '解释选中的内容',
    prompt: '解释选中的内容',
    icon: BotIcon,
  },
]

export interface AgentPanelProps {
  readonly deps: AgentPanelDeps
  /** 从首页命令行带入的首条指令:挂载后自动执行一次 */
  readonly initialPrompt?: string
  /** dock:底部浮层;feed:对话流中的内联 Agent 区域 */
  readonly variant?: 'dock' | 'feed'
  /** feed 模式下插在消息与执行记录之间的画布结果卡片 */
  readonly canvasSlot?: ReactNode
  /** 首条 prompt 已被消费:避免切换视图/重挂载时重复执行 */
  readonly onPromptConsumed?: () => void
  /** 从编辑器底部 composer 提交的指令:由面板消费一次 */
  readonly externalPrompt?: { readonly id: number; readonly text: string } | null
  readonly onExternalPromptConsumed?: () => void
}

export function AgentPanel({
  deps,
  initialPrompt,
  variant = 'dock',
  canvasSlot,
  onPromptConsumed,
  externalPrompt,
  onExternalPromptConsumed,
}: AgentPanelProps) {
  const isFeed = variant === 'feed'
  const [initialThread] = useState(loadPersistedThread)
  const [entries, setEntries] = useState<readonly ChatEntry[]>(initialThread?.entries ?? [])
  const [records, setRecords] = useState<readonly ExecutionRecordEntry[]>(
    initialThread?.records ?? [],
  )
  /** episode 顺序表:episode-started 记录,执行记录按它分组展示(规格) */
  const [episodes, setEpisodes] = useState<readonly string[]>(initialThread?.episodes ?? [])
  const [input, setInput] = useState('')
  /** 一轮指令进行中:禁用输入,避免并发 converse */
  const [busy, setBusy] = useState(false)
  /** 消息/执行记录抽屉:发送时自动展开,用户可收起看画布 */
  const [threadOpen, setThreadOpen] = useState(true)
  const endRef = useRef<HTMLDivElement>(null)

  // 新消息/执行记录/运行状态变化时滚到底部(jsdom 未实现 scrollIntoView 时安全跳过)
  useEffect(() => {
    if (!threadOpen || isFeed) return
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [entries, records, busy, threadOpen, isFeed])

  // 一轮结束后落一次本地快照;不在流式过程中逐 token 写 localStorage
  useEffect(() => {
    if (busy) return
    try {
      window.localStorage.setItem(
        AGENT_THREAD_STORAGE_KEY,
        JSON.stringify({ entries, records, episodes }),
      )
    } catch {
      // 本地存储写失败不影响对话
    }
  }, [entries, records, episodes, busy])

  /** 执行一次工具调用并回传:任何桥接异常都兜底为失败结果,保证 resume 必然发生、流不悬挂 */
  const executeToolCall = useCallback(
    async (call: ToolCall, episode: string): Promise<void> => {
      setRecords((prev) => [
        ...prev,
        {
          callId: call.callId,
          toolName: call.toolName,
          episode,
          inputSummary: summarizeInput(call.input),
          status: 'running',
        },
      ])

      let result: ToolExecutionResult
      try {
        result = await deps.executeTool(call, episode)
      } catch (err) {
        result = {
          ok: false,
          toolName: call.toolName,
          callId: call.callId,
          code: 'execution_failed',
          message: `工具桥接执行异常:${err instanceof Error ? err.message : String(err)}`,
        }
      }

      setRecords((prev) =>
        prev.map((record) =>
          record.callId === call.callId
            ? { ...record, status: result.ok ? 'success' : 'failure', result }
            : record,
        ),
      )
      deps.runtime.resume(call.callId, result)
    },
    [deps],
  )

  const sendInstruction = useCallback(
    async (raw: string): Promise<void> => {
      const text = raw.trim()
      if (text === '' || busy) return
      setThreadOpen(true)
      setInput('')
      setEntries((prev) => [...prev, { kind: 'user', id: nextViewId('user'), text }])
      setBusy(true)

      // 当前流式文本的条目 ID:首条 delta 开流,text-done 定型后置空
      let streamId: string | null = null
      const finalizeStream = (): void => {
        if (streamId === null) return
        const id = streamId
        streamId = null
        setEntries((prev) =>
          prev.map((entry) =>
            entry.kind === 'agent-text' && entry.id === id ? { ...entry, done: true } : entry,
          ),
        )
      }

      try {
        for await (const event of deps.runtime.converse({ message: text })) {
          switch (event.kind) {
            case 'episode-started':
              // 记录当前 episode(去重),执行记录分组展示依据
              setEpisodes((prev) =>
                prev.includes(event.episode) ? prev : [...prev, event.episode],
              )
              break
            case 'text-delta':
              if (streamId === null) {
                streamId = nextViewId('agent')
                const id = streamId
                setEntries((prev) => [
                  ...prev,
                  { kind: 'agent-text', id, text: event.text, done: false },
                ])
              } else {
                const id = streamId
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
            case 'tool-call':
              // 工具调用回合非流式:先定型已有文本,再进入执行 → resume 循环
              finalizeStream()
              await executeToolCall(event.call, event.episode)
              break
            case 'error':
              // error 不终止流(实现可能先出错、后兜底),仅展示可读信息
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
            case 'turn-done':
              break // 终止事件:由 finally 恢复输入态
          }
        }
      } finally {
        finalizeStream() // 兜底:实现漏发 text-done 时也定型
        setBusy(false)
      }
    },
    [busy, deps, executeToolCall],
  )

  const handleSubmit = () => {
    void sendInstruction(input)
  }

  // 首页命令行提交后把 prompt 带入 dock:仅在挂载后自动执行一次
  const initialConsumed = useRef(false)
  useEffect(() => {
    if (initialPrompt === undefined || initialConsumed.current) return
    initialConsumed.current = true
    void sendInstruction(initialPrompt)
    onPromptConsumed?.()
  }, [initialPrompt, sendInstruction, onPromptConsumed])

  // 编辑器底部 composer 的指令:面板已在 feed 中挂载,直接复用同一套对话状态
  useEffect(() => {
    if (!externalPrompt) return
    // 放到下一拍,避免在 effect 同步 setState 触发级联渲染
    const timer = window.setTimeout(() => {
      void sendInstruction(externalPrompt.text)
      onExternalPromptConsumed?.()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [externalPrompt, sendInstruction, onExternalPromptConsumed])

  const isEmpty = entries.length === 0 && records.length === 0

  return (
    <section className={isFeed ? 'agent-feed' : 'agent-dock'} aria-label="Agent 面板">
      {!isEmpty && (isFeed || threadOpen) && (
        <div className={isFeed ? 'feed-thread' : 'agent-thread'}>
          <div className={isFeed ? 'feed-thread-inner' : 'agent-thread-scroll'}>
            <ol className="message-list" aria-label="消息流">
              {entries.map((entry) => {
                if (entry.kind === 'user') {
                  return (
                    <li key={entry.id} className="message-row user">
                      <div className="message-body">
                        <div className="message-meta">你</div>
                        <div className="user-bubble">{entry.text}</div>
                      </div>
                    </li>
                  )
                }
                if (entry.kind === 'agent-text') {
                  return (
                    <li key={entry.id} className="message-row agent">
                      <div className="agent-avatar">
                        <BotIcon size={13} />
                      </div>
                      <div className="message-body">
                        <div className="message-meta">Agent</div>
                        <div className="agent-text">
                          {entry.text}
                          {!entry.done && <span className="streaming-cursor" aria-hidden="true" />}
                        </div>
                      </div>
                    </li>
                  )
                }
                return (
                  <li key={entry.id} className="message-row agent">
                    <div className="agent-avatar">
                      <AlertIcon size={13} />
                    </div>
                    <div className="message-body">
                      <div className="message-meta">Agent</div>
                      <div className="error-bubble" role="alert">
                        <AlertIcon size={13} />
                        <span>{entry.message}</span>
                        {entry.retryable && <span className="error-retry">(可重试)</span>}
                      </div>
                    </div>
                  </li>
                )
              })}
              {busy && (
                <li className="message-row agent">
                  <div className="agent-avatar">
                    <BotIcon size={13} />
                  </div>
                  <div className="typing-row">
                    <span className="typing-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    Agent 正在执行…
                  </div>
                </li>
              )}
            </ol>

            {isFeed && canvasSlot}

            <ExecutionLog records={records} episodes={episodes} onHighlight={deps.onHighlight} />
            <div ref={endRef} />
          </div>
        </div>
      )}

      <form
        className="agent-composer"
        onSubmit={(event) => {
          event.preventDefault()
          handleSubmit()
        }}
      >
        <div className="composer-head">
          <div className="agent-orb">
            <SparklesIcon size={16} />
          </div>
          <div className="composer-title">
            <strong>Agent</strong>
            <span>Mock · 离线演示模式</span>
          </div>
          <span className="composer-badge">M1</span>
          {!isEmpty && !isFeed && (
            <button
              type="button"
              className="dock-toggle"
              aria-label={threadOpen ? '收起对话' : '展开对话'}
              title={threadOpen ? '收起对话' : '展开对话'}
              onClick={() => setThreadOpen((open) => !open)}
            >
              <ChevronIcon size={14} className={threadOpen ? 'rotated' : ''} />
            </button>
          )}
        </div>

        {isEmpty && !isFeed && (
          <div className="dock-suggestions">
            {SUGGESTIONS.map((suggestion) => {
              const SuggestionIcon = suggestion.icon
              return (
                <button
                  key={suggestion.title}
                  type="button"
                  className="dock-suggestion"
                  onClick={() => void sendInstruction(suggestion.prompt)}
                >
                  <SuggestionIcon size={13} />
                  {suggestion.title}
                </button>
              )
            })}
          </div>
        )}

        <div className="composer-shell">
          <textarea
            aria-label="指令输入"
            data-agent-input
            className="composer-input"
            rows={1}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                handleSubmit()
              }
            }}
            placeholder="描述你想创建的画布内容…"
            disabled={busy}
          />
          <div className="composer-actions">
            <button
              type="button"
              className="composer-btn"
              aria-label="添加附件"
              title="添加附件（M2）"
              disabled
            >
              <PaperclipIcon size={16} />
            </button>
            <span className="composer-spacer" />
            <button
              type="submit"
              className="send-btn"
              aria-label="发送"
              disabled={busy || input.trim() === ''}
            >
              <SendIcon size={15} />
            </button>
          </div>
        </div>
        <div className="composer-hint">
          <span>Enter 发送 · Shift + Enter 换行</span>
          <span>Mock 模式</span>
        </div>
      </form>
    </section>
  )
}
