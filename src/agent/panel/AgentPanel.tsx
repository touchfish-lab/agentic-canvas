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

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAgentHarness } from './useAgentHarness'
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
  StopIcon,
} from './icons'

import { DEFAULT_CANVAS_ID, threadStorageKey } from './storage'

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

function loadPersistedThread(canvasId: string): PersistedThread | null {
  try {
    const raw = window.localStorage.getItem(threadStorageKey(canvasId))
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
  /** per-canvas 对话命名空间;缺省为 M1 的 default 键 */
  readonly canvasId?: string
}

export function AgentPanel({
  deps,
  initialPrompt,
  variant = 'dock',
  canvasSlot,
  onPromptConsumed,
  externalPrompt,
  onExternalPromptConsumed,
  canvasId = DEFAULT_CANVAS_ID,
}: AgentPanelProps) {
  const isFeed = variant === 'feed'
  const [initialThread] = useState(() => loadPersistedThread(canvasId))
  const { entries, records, episodes, busy, send, retry, stop, canRetry } = useAgentHarness(
    deps,
    initialThread,
    canvasId,
  )
  const [input, setInput] = useState('')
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
        threadStorageKey(canvasId),
        JSON.stringify({ entries, records, episodes }),
      )
    } catch {
      // 本地存储写失败不影响对话
    }
  }, [entries, records, episodes, busy, canvasId])

  const handleSubmit = () => {
    const text = input.trim()
    if (text === '') return
    setInput('')
    setThreadOpen(true)
    void send(text)
  }

  // 首页命令行提交后把 prompt 带入 dock:仅在挂载后自动执行一次
  const initialConsumed = useRef(false)
  useEffect(() => {
    if (initialPrompt === undefined || initialConsumed.current) return
    initialConsumed.current = true
    setThreadOpen(true)
    void send(initialPrompt)
    onPromptConsumed?.()
  }, [initialPrompt, send, onPromptConsumed])

  // 编辑器底部 composer 的指令:面板已在 feed 中挂载,直接复用同一套对话状态
  useEffect(() => {
    if (!externalPrompt) return
    // 放到下一拍,避免在 effect 同步 setState 触发级联渲染
    const timer = window.setTimeout(() => {
      setThreadOpen(true)
      void send(externalPrompt.text)
      onExternalPromptConsumed?.()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [externalPrompt, send, onExternalPromptConsumed])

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
                        {entry.retryable && canRetry && (
                          <>
                            <span className="error-retry">(可重试)</span>
                            <button
                              type="button"
                              className="error-retry-btn"
                              onClick={() => void retry()}
                            >
                              重试
                            </button>
                          </>
                        )}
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
                  onClick={() => {
                    setThreadOpen(true)
                    void send(suggestion.prompt)
                  }}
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
            {busy ? (
              <button type="button" className="send-btn stop-btn" aria-label="停止" onClick={stop}>
                <StopIcon size={15} />
              </button>
            ) : (
              <button
                type="submit"
                className="send-btn"
                aria-label="发送"
                disabled={input.trim() === ''}
              >
                <SendIcon size={15} />
              </button>
            )}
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
