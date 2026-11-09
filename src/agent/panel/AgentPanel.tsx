/**
 * Agent 对话面板(M1 任务 4.1~4.3,规格 agent-panel)。
 *
 * M2 形态:消息/执行记录从 per-canvas AgentSession 派生,loop 由 AgentHarness 驱动。
 * 组件本身不再持有 Runtime 循环,也不再单独持久化 thread 快照。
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
import { useAgentHarness } from './useAgentHarness'
import { MAX_IMAGES, MAX_TOTAL_IMAGE_CHARS, imageFilesFromTransfer, readImageFile } from './images'
import type { AgentImage } from '../../shared/agent-runtime'

function formatTokenCount(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
}
import { ExecutionLog } from './ExecutionLog'
import type { AgentPanelDeps } from './types'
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

import { DEFAULT_CANVAS_ID } from './storage'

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
  readonly initialImages?: readonly AgentImage[]
  /** dock:底部浮层;feed:对话流中的内联 Agent 区域 */
  readonly variant?: 'dock' | 'feed'
  /** feed 模式下插在消息与执行记录之间的画布结果卡片 */
  readonly canvasSlot?: ReactNode
  /** 首条 prompt 已被消费:避免切换视图/重挂载时重复执行 */
  readonly onPromptConsumed?: () => void
  /** 从编辑器底部 composer 提交的指令:由面板消费一次 */
  readonly externalPrompt?: {
    readonly id: number
    readonly text: string
    readonly images?: readonly AgentImage[]
  } | null
  readonly onExternalPromptConsumed?: () => void
  /** per-canvas 对话命名空间;缺省为 M1 的 default 键 */
  readonly canvasId?: string
  /** Mock / OpenAI / Anthropic 等运行模式标签 */
  readonly modeLabel?: string
  /** 可切换的运行模式;只有一项时不渲染选择器(避免 Mock-only 环境出现空交互) */
  readonly modeOptions?: readonly { readonly value: string; readonly label: string }[]
  readonly activeMode?: string
  readonly onModeChange?: (value: string) => void
}

export function AgentPanel({
  deps,
  initialPrompt,
  initialImages = [],
  variant = 'dock',
  canvasSlot,
  onPromptConsumed,
  externalPrompt,
  onExternalPromptConsumed,
  canvasId = DEFAULT_CANVAS_ID,
  modeLabel = 'Mock 模式',
  modeOptions,
  activeMode,
  onModeChange,
}: AgentPanelProps) {
  const isFeed = variant === 'feed'
  const {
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
  } = useAgentHarness(deps, canvasId)
  const [input, setInput] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [imageError, setImageError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  /** 消息/执行记录抽屉:发送时自动展开,用户可收起看画布 */
  const [threadOpen, setThreadOpen] = useState(true)
  const endRef = useRef<HTMLDivElement>(null)

  // 新消息/执行记录/运行状态变化时滚到底部(jsdom 未实现 scrollIntoView 时安全跳过)
  useEffect(() => {
    if (!threadOpen || isFeed) return
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [entries, records, busy, threadOpen, isFeed])

  const addImages = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return
      setImageError(null)
      const remaining = MAX_IMAGES - images.length
      if (remaining <= 0) {
        setImageError(`最多添加 ${MAX_IMAGES} 张图片`)
        return
      }
      try {
        const next = await Promise.all(files.slice(0, remaining).map(readImageFile))
        const currentChars = images.reduce((sum, image) => sum + image.data.length, 0)
        const nextChars = next.reduce((sum, image) => sum + image.data.length, 0)
        if (currentChars + nextChars > MAX_TOTAL_IMAGE_CHARS) {
          setImageError('图片总大小过大,请减少图片数量或压缩后再试')
          return
        }
        setImages((current) => [...current, ...next].slice(0, MAX_IMAGES))
      } catch (error) {
        setImageError(error instanceof Error ? error.message : String(error))
      }
    },
    [images],
  )

  // 画布/任意位置粘贴图片都交给当前 Agent 输入框;不覆盖纯文本粘贴
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      // 画布底部 composer 有自己的附件栏,不要重复收进隐藏的 feed 面板
      if (
        event.target instanceof Element &&
        event.target.closest('.canvas-agent-composer') !== null
      ) {
        return
      }
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages])

  const handleSubmit = () => {
    const text = input.trim()
    if (text === '' && images.length === 0) return
    const attached = images
    setInput('')
    setImages([])
    setImageError(null)
    setThreadOpen(true)
    void send(text, attached)
  }

  // 首页命令行提交后把 prompt 带入 dock:仅在挂载后自动执行一次
  const initialConsumed = useRef(false)
  useEffect(() => {
    if (initialPrompt === undefined || initialConsumed.current || locked) return
    initialConsumed.current = true
    setThreadOpen(true)
    void send(initialPrompt, initialImages)
    onPromptConsumed?.()
  }, [initialPrompt, initialImages, locked, send, onPromptConsumed])

  // 编辑器底部 composer 的指令:面板已在 feed 中挂载,直接复用同一套对话状态
  useEffect(() => {
    if (!externalPrompt || busy || locked) return
    // 放到下一拍,避免在 effect 同步 setState 触发级联渲染
    const timer = window.setTimeout(() => {
      setThreadOpen(true)
      void send(externalPrompt.text, externalPrompt.images ?? [])
      onExternalPromptConsumed?.()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [externalPrompt, busy, locked, send, onExternalPromptConsumed])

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
                        {entry.images !== undefined && entry.images.length > 0 && (
                          <div className="user-images">
                            {entry.images.map((image, index) => (
                              <img
                                key={`${entry.id}-image-${index}`}
                                src={`data:${image.mediaType};base64,${image.data}`}
                                alt={image.name ?? `附图 ${index + 1}`}
                                className="user-image"
                              />
                            ))}
                          </div>
                        )}
                        {entry.text !== '' && <div className="user-bubble">{entry.text}</div>}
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
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={(event) => {
          const files = imageFilesFromTransfer(event.dataTransfer)
          if (files.length === 0) return
          event.preventDefault()
          void addImages(files)
        }}
      >
        <div className="composer-head">
          <div className="agent-orb">
            <SparklesIcon size={16} />
          </div>
          <div className="composer-title">
            <strong>Agent</strong>
            <span>
              {modeLabel.toLowerCase().includes('mock')
                ? 'Mock · 离线演示模式'
                : `${modeLabel} · 实时模型`}
            </span>
          </div>
          <span className="composer-badge">M2</span>
          {modeOptions !== undefined && modeOptions.length > 1 && (
            <select
              className="composer-mode"
              aria-label="Agent 模式"
              value={activeMode ?? modeOptions[0]?.value}
              disabled={busy || locked}
              title={busy === true ? '本轮结束后可切换模式' : '切换 Mock / 真实 provider'}
              onChange={(event) => onModeChange?.(event.target.value)}
            >
              {modeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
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
          {images.length > 0 && (
            <div className="composer-image-rail" aria-label="待发送图片">
              {images.map((image, index) => (
                <div className="composer-image-item" key={`${image.name ?? 'image'}-${index}`}>
                  <img
                    src={`data:${image.mediaType};base64,${image.data}`}
                    alt={image.name ?? `附图 ${index + 1}`}
                    className="composer-image"
                  />
                  <button
                    type="button"
                    className="composer-image-remove"
                    aria-label={`移除图片 ${index + 1}`}
                    onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          {imageError !== null && (
            <div className="composer-image-error" role="alert">
              {imageError}
            </div>
          )}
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
            placeholder="描述你想创建的画布内容，或粘贴图片…"
            disabled={busy || locked}
          />
          <div className="composer-actions">
            <button
              type="button"
              className="composer-btn"
              aria-label="添加图片"
              title="添加图片"
              disabled={busy || locked || images.length >= MAX_IMAGES}
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon size={16} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              data-testid="agent-image-input"
              style={{ display: 'none' }}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])]
                event.target.value = ''
                void addImages(files)
              }}
            />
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
                disabled={locked || (input.trim() === '' && images.length === 0)}
              >
                <SendIcon size={15} />
              </button>
            )}
          </div>
        </div>
        <div className="composer-hint">
          {locked ? (
            <span className="composer-notice">另一个标签页正在使用当前画布，当前页为只读</span>
          ) : notice === null ? (
            <span>Enter 发送 · Shift + Enter 换行</span>
          ) : (
            <span className="composer-notice" role="status">
              {notice}
            </span>
          )}
          <span>
            {modeLabel}
            {diagnostics.request === undefined
              ? ''
              : ` · ${formatTokenCount(diagnostics.request.estimatedTokens)} / ${formatTokenCount(diagnostics.request.contextWindow)}`}
            {diagnostics.compactionCount === 0 ? '' : ` · 已压缩 ${diagnostics.compactionCount} 次`}
          </span>
        </div>
      </form>
    </section>
  )
}
