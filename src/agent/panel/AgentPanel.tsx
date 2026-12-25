import { mindmapRecoveryDraft } from './mindmapRecovery'
import { UserBubble } from './UserBubble'
import { useTextAttachment } from './TextAttachment'
import { visibleReply } from './sessionView'
import { useComposerInput, useComposerDraft } from './useComposerDraft'
import { countDeletions, formatDeletionCounts } from './deleteApproval'
import { WorkbenchControls, type WorkbenchModelProps } from './ComposerControls'
import { MarkdownText } from './MarkdownText'
/**
 * Agent 对话面板(M1 任务 4.1~4.3,规格 agent-panel,工作台协作舱升级)。
 *
 * 职责与边界:
 * - 支持三种视图形态: dock(底部浮层) / feed(宽屏对话流) / sidebar(工作台右侧同屏协作舱);
 * - 支持外部注入单一 UseAgentHarnessResult 控制器,实现右侧协作舱与对话流共享同一会话源;
 * - 渲染流式思考过程折叠块(agent-thinking)、Dry-Run 预览确认卡片、按轮次内嵌工具步骤、
 *   思考强度四档调节、自定义模型覆盖、Token 环形指示器与引用定位高亮。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAgentHarness, type UseAgentHarnessResult } from './useAgentHarness'
import { MAX_IMAGES, MAX_TOTAL_IMAGE_CHARS, imageFilesFromTransfer, readImageFile } from './images'
import type { AgentImage } from '../../shared/agent-runtime'
import type { CanvasWriteMode, ThinkingEffort } from '../runtime/providers/types'
import { EpisodeExecutionGroup, ExecutionLog, LiveExecutionStatusRow } from './ExecutionLog'
import {
  deriveActiveTurnId,
  deriveLiveExecutionStatus,
  findLatestLiveFailure,
  latestTurnError,
} from './sessionView'
import type { AttributionKind } from '../../canvas/attribution'
import { ModeSelect } from './ModeSelect'
import { replyDisplayTexts } from './toolResultEcho'
import {
  AddContextControl,
  ContextChipsRail,
  type AddContextControlHandle,
  type ComposerPopupMode,
} from './ContextComposerBar'
import { detectInlineTrigger, inlineTriggerKey, stripInlineTrigger } from './contextTrigger'
import {
  composePromptWithContext,
  type CanvasSkill,
  type MentionedElementRef,
} from '../skills/catalog'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry } from './types'
import {
  formatProviderFailureReport,
  isProviderSettingsFailure,
  parseProviderFailureMessage,
} from '../runtime/providerErrors'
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

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
}

function formatThinkingDuration(ms: number): string {
  const safeMs = Math.max(0, ms)
  if (safeMs < 60_000) return `${(safeMs / 1000).toFixed(1)}s`
  const totalSeconds = Math.round(safeMs / 1000)
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${mins}m ${secs}s`
}

const ThinkingEntry = memo(function ThinkingEntry({
  entry,
}: {
  readonly entry: Extract<ChatEntry, { readonly kind: 'agent-thinking' }>
}) {
  const [now, setNow] = useState<number | null>(null)
  const startedAt = entry.startedAt
  const isRunning = !entry.done && startedAt !== undefined

  useEffect(() => {
    if (!isRunning) return
    const timer = window.setInterval(() => {
      setNow(Date.now())
    }, 200)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const label = entry.done
    ? entry.durationMs !== undefined
      ? `已思考 ${formatThinkingDuration(entry.durationMs)}`
      : '思考过程'
    : startedAt !== undefined && now !== null
      ? `正在思考… ${formatThinkingDuration(Math.max(0, now - startedAt))}`
      : '正在思考…'

  return (
    <li className="message-row agent thinking-row">
      <div className="message-body thinking-message-body">
        <details className="thinking-block" data-testid="thinking-block">
          <summary className="thinking-summary">
            <span className={`thinking-dot${entry.done ? ' is-done' : ''}`} aria-hidden="true" />
            <span className="thinking-label">{label}</span>
            <ChevronIcon size={12} className="thinking-chevron" />
          </summary>
          <div className="thinking-body">{visibleReply(entry.text)}</div>
        </details>
      </div>
    </li>
  )
})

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
  readonly onFirstPrompt?: (text: string) => void
  readonly deps: AgentPanelDeps
  /** 可选外部控制器:传入时复用外层单一 useAgentHarness 会话状态 */
  readonly controller?: UseAgentHarnessResult
  /** 从首页命令行带入的首条指令:挂载后自动执行一次 */
  readonly initialPrompt?: string
  readonly initialImages?: readonly AgentImage[]
  /** dock:底部浮层;feed:对话流中的内联 Agent 区域;sidebar:工作台右侧同屏协作舱 */
  readonly variant?: 'dock' | 'feed' | 'sidebar'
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
  /** native:发送 image block;local:本地转成 image_context 文本,不发送图片 */
  readonly imageMode?: 'native' | 'local'
  /** Mock / OpenAI / Anthropic 等运行模式标签 */
  readonly modeLabel?: string
  /** 可切换的运行模式;只有一项时不渲染选择器(避免 Mock-only 环境出现空交互) */
  readonly modeOptions?: readonly { readonly value: string; readonly label: string }[]
  readonly activeMode?: string
  readonly onModeChange?: (value: string) => void
  /** 是否渲染模式选择器;画布工作区中顶栏已挂载唯一选择器时设为 false */
  readonly showModeSelect?: boolean
  /**
   * 输入框下方的发送 / 换行快捷键提示(issue #157)。按平台格式化属于展示关注点,
   * 由 app 层用同一个格式化函数生成后传入;面板层不引用 app 层,未传时不渲染这一段。
   */
  readonly composerShortcutHint?: string
  /** 思考强度档位与回调 */
  readonly thinkingEffort?: ThinkingEffort
  readonly onThinkingEffortChange?: (effort: ThinkingEffort) => void
  /** 画布写入权限模式（Agent 编辑 / Ask 只读）与回调 */
  readonly writeMode?: CanvasWriteMode
  readonly onWriteModeChange?: (mode: CanvasWriteMode) => void
  /** 自定义模型覆盖名称与回调 */
  readonly modelControls?: WorkbenchModelProps
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  /** 画布当前选中元素数,用于在输入框显示关联上下文徽标 */
  readonly selectedCount?: number
  /** 画布所有可见元素列表,供 `@ 提及画布元素` 浮层实时搜索与高亮 */
  readonly canvasElements?: readonly MentionedElementRef[]
  /** 同步当前回合通过 `@` 显式提及的元素 ID，供 ContextBuilder 置顶注入 */
  readonly onMentionedIdsChange?: (ids: readonly string[]) => void
  /** `@` 浮层悬停时纯高亮回调（不强制平移视口，避免鼠标扫过时画布跳动） */
  readonly onHoverHighlight?: (ids: readonly string[]) => void
  /** 执行记录轮次分组头悬停 / 聚焦时的瞬态归因高亮上报 */
  readonly onTransientHighlight?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  /** 键盘 focus / blur 的独立来源上报 */
  readonly onTransientFocus?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  readonly onTransientBlur?: () => void
  /** 从 `+` 菜单导入画布 JSON 或故障复现包 */
  readonly onImportCanvasFile?: (file: File) => void
  /** 从 `+` 菜单打开 Mermaid 双向转换工作台 */
  readonly onOpenMermaidStudio?: () => void
  /** 画布元素可读标签映射,供引用胶囊显示可读标题 */
  readonly elementLabels?: Readonly<Record<string, string>>
  /** 已被撤销的 episode 集合与定向撤回回调 */
  readonly revertedEpisodes?: ReadonlySet<string>
  readonly onRevertEpisode?: (episode: string) => void
  /**
   * 401 / 403 这类要改配置才能解决的失败:错误气泡「打开设置」按钮的回调。
   * 由组装层打开设置抽屉并定位到供应商配置;面板不依赖设置界面的实现。
   */
  readonly onOpenProviderSettings?: () => void
  /** 右侧「对话与审计」抽屉只读空态下，点击引导按钮聚焦画布统一指令栏（issue #192） */
  readonly onFocusCommandBar?: () => void
  /** 由改动回执「详情」触发：滚动定位到对应 episode 的执行摘要（issue #193） */
  readonly focusedEpisode?: { readonly episode: string; readonly nonce: number } | null
}

function TokenRing({ used, limit }: { readonly used: number; readonly limit: number }) {
  const ratio = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - ratio)
  const tone = ratio > 0.85 ? '#ef4444' : ratio > 0.6 ? '#f59e0b' : 'currentColor'
  return (
    <span
      className="token-ring-wrap"
      title={`上下文已用 ${used} / ${limit} tokens (${Math.round(ratio * 100)}%)`}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.2"
          strokeWidth="2"
        />
        <circle
          cx="8"
          cy="8"
          r={radius}
          fill="none"
          stroke={tone}
          strokeWidth="2"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      </svg>
      <span>
        {formatTokenCount(used)} / {formatTokenCount(limit)}
      </span>
    </span>
  )
}

/** 「复制错误详情」的结果提示 */
type CopyState = 'idle' | 'copied' | 'failed'

/**
 * 写入剪贴板:优先用异步剪贴板接口;非安全上下文(如局域网 IP 访问)或权限被拒时,
 * 退回到临时输入框方案,并把焦点还给原来的元素。
 */
async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard !== undefined) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 权限被拒或文档失焦:继续尝试下面的兼容方案
    }
  }
  const previousFocus = document.activeElement
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  try {
    textarea.select()
    return typeof document.execCommand === 'function' && document.execCommand('copy')
  } finally {
    textarea.remove()
    if (previousFocus instanceof HTMLElement) previousFocus.focus()
  }
}

interface ErrorEntryProps {
  readonly onSimplify?: (() => void) | undefined
  readonly entry: Extract<ChatEntry, { kind: 'error' }>
  readonly retry: () => Promise<void>
  readonly canRetry: boolean
  readonly onOpenProviderSettings?: () => void
}

/**
 * 消息流里的错误条目(issue #165)。
 * 供应商请求失败时 message 是 Runtime 编排好的固定格式,这里还原成「发生了什么 / 建议动作 / 服务端原文与状态码」,
 * 并提供「打开设置」(仅 401 / 403)、「复制错误详情」;其它 Runtime 错误仍按原文展示。
 * 仅最近一轮的错误可操作，已知超限的导图通过草稿精简。
 */
const ErrorEntry = memo(function ErrorEntry({
  entry,
  onSimplify,
  retry,
  canRetry,
  onOpenProviderSettings,
}: ErrorEntryProps) {
  const [copyState, setCopyState] = useState<CopyState>('idle')
  const failure = parseProviderFailureMessage(entry.message)

  const handleCopy = async (): Promise<void> => {
    if (failure === null) return
    const copied = await copyTextToClipboard(formatProviderFailureReport(failure))
    setCopyState(copied ? 'copied' : 'failed')
  }

  const showSettings =
    failure !== null &&
    isProviderSettingsFailure(failure.kind) &&
    onOpenProviderSettings !== undefined
  const showRetry = entry.retryable && canRetry

  return (
    <>
      <div className="error-bubble" role="alert" data-testid="agent-error-bubble">
        <AlertIcon size={13} />
        <div className="error-content">
          {failure === null ? (
            <span>{entry.message}</span>
          ) : (
            <>
              <span className="error-headline">{failure.headline}</span>
              <span className="error-suggestion">建议：{failure.suggestion}</span>
              <span className="error-detail">{failure.detailLine}</span>
            </>
          )}
          {entry.appliedTransactions !== undefined && (
            <span>本轮已应用 {entry.appliedTransactions} 个事务。</span>
          )}
          {(showSettings || failure !== null || showRetry) && (
            <div className="error-actions">
              {showSettings && (
                <button
                  type="button"
                  className="error-action-btn"
                  data-testid="error-open-settings"
                  onClick={onOpenProviderSettings}
                >
                  打开设置
                </button>
              )}
              {failure !== null && (
                <button
                  type="button"
                  className="error-action-btn"
                  data-testid="error-copy-details"
                  onClick={() => void handleCopy()}
                >
                  复制错误详情
                </button>
              )}
              {showRetry && onSimplify && (
                <button type="button" className="error-retry-btn" onClick={onSimplify}>
                  起草精简请求
                </button>
              )}
              {showRetry && !onSimplify && (
                <>
                  <span className="error-retry">(可重试)</span>
                  <button
                    type="button"
                    className="error-retry-btn"
                    data-testid="error-retry"
                    onClick={() => void retry()}
                  >
                    重试
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {copyState !== 'idle' && (
        <span className="error-copy-status" role="status">
          {copyState === 'copied' ? '错误详情已复制' : '复制失败，请手动选择上方文字复制'}
        </span>
      )}
    </>
  )
})

const AgentReply = memo(function AgentReply({
  displayText,
  done,
}: {
  displayText: string
  done: boolean
}) {
  return (
    <li className="message-row agent">
      <div className="agent-avatar">
        <BotIcon size={13} />
      </div>
      <div className="message-body">
        <div className="message-meta">Agent</div>
        <div className="agent-text">
          <MarkdownText content={displayText} />
          {!done && <span className="streaming-cursor" aria-hidden="true" />}
        </div>
      </div>
    </li>
  )
})

/**
 * 渲染消息流里的一条条目。
 * replyTexts 是每条 Agent 回复应当显示的文本(issue #163:与工具结果原文重复的部分已剔除);
 * 去重后无内容可显示的回复返回 null,不渲染空气泡。
 */
function renderEntryNode(
  entry: ChatEntry,
  retry: () => Promise<void>,
  canRetry: boolean,
  replyTexts?: ReadonlyMap<string, string>,
  onOpenProviderSettings?: () => void,
  onSimplify?: () => void,
): ReactNode {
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
          {entry.text !== '' && <UserBubble text={entry.text} />}
        </div>
      </li>
    )
  }

  if (entry.kind === 'agent-thinking') {
    return <ThinkingEntry key={entry.id} entry={entry} />
  }

  if (entry.kind === 'agent-text') {
    const text = visibleReply(replyTexts?.get(entry.id) ?? entry.text)
    // 整条回复都是工具结果原文的重复:执行记录卡片里已有,不再渲染
    if (text === '') return null
    return <AgentReply key={entry.id} displayText={text} done={entry.done} />
  }

  return (
    <li key={entry.id} className="message-row agent">
      <div className="agent-avatar">
        <AlertIcon size={13} />
      </div>
      <div className="message-body">
        <div className="message-meta">Agent</div>
        <ErrorEntry
          entry={entry}
          onSimplify={onSimplify}
          retry={retry}
          canRetry={canRetry}
          onOpenProviderSettings={onOpenProviderSettings}
        />
      </div>
    </li>
  )
}

function AgentPanelControlled(props: AgentPanelProps) {
  const harness = useAgentHarness(props.deps, props.canvasId ?? DEFAULT_CANVAS_ID, {
    imageMode: props.imageMode ?? 'native',
    ...(props.writeMode === undefined ? {} : { writeMode: props.writeMode }),
  })
  return <AgentPanelView {...props} harness={harness} />
}

export function AgentPanel(props: AgentPanelProps) {
  if (props.controller !== undefined) {
    return <AgentPanelView {...props} harness={props.controller} />
  }
  return <AgentPanelControlled {...props} />
}

function AgentPanelView({
  onFirstPrompt,
  deps,
  harness,
  initialPrompt,
  initialImages = [],
  variant = 'dock',
  canvasSlot,
  onPromptConsumed,
  externalPrompt,
  onExternalPromptConsumed,
  modeLabel = 'Mock 模式',
  modeOptions,
  activeMode,
  onModeChange,
  showModeSelect = true,
  composerShortcutHint,
  thinkingEffort = 'none',
  onThinkingEffortChange,
  writeMode = 'edit',
  onWriteModeChange,
  modelControls,
  selectedCount = 0,
  canvasElements,
  onMentionedIdsChange,
  onHoverHighlight,
  onTransientHighlight,
  onTransientFocus,
  onTransientBlur,
  onImportCanvasFile,
  onOpenMermaidStudio,
  elementLabels,
  revertedEpisodes,
  onRevertEpisode,
  onOpenProviderSettings,
  focusedEpisode = null,
}: AgentPanelProps & { readonly harness: UseAgentHarnessResult }) {
  const isFeed = variant === 'feed'
  const isSidebar = variant === 'sidebar'
  const {
    entries,
    records,
    episodes,
    instructionEpisodes,
    busy,
    activeTurnId: harnessActiveTurnId,
    send,
    steer,
    pendingSteers,
    retry,
    stop,
    canRetry,
    notice,
    diagnostics,
    pendingApproval,
    locked,
  } = harness
  const {
    input,
    setInput,
    images,
    setImages,
    activeSkill,
    setActiveSkill,
    mentionedElementIds,
    setMentionedElementIds,
    textAttachment,
    prepareSubmission,
  } = useComposerDraft()
  const [imageError, setImageError] = useState<string | null>(null)
  const [popupMode, setPopupMode] = useState<ComposerPopupMode>('closed')
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const panelRootRef = useRef<HTMLElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachment = useTextAttachment(textAttachment)
  const importInputRef = useRef<HTMLInputElement>(null)
  const { composerInputRef, caret, setSelection, restoreRef } = useComposerInput(input)
  const contextControlRef = useRef<AddContextControlHandle>(null)
  const submitTokenRef = useRef(0)
  /** 消息/执行记录抽屉:发送时自动展开,用户可收起看画布 */
  const [threadOpen, setThreadOpen] = useState(true)
  const lastUserTurn = entries.reduce(
    (id, entry) => (entry.kind === 'user' ? (entry.turnId ?? entry.id) : id),
    '',
  )
  const [pausedForTurn, setPausedForTurn] = useState<string | null>(null)
  const showScrollToBottom = pausedForTurn === lastUserTurn
  const threadScrollRef = useRef<HTMLDivElement>(null)
  const lastTop = useRef(0)
  const smoothTarget = useRef<number | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const handleThreadScroll = useCallback(() => {
    const el = threadScrollRef.current
    if (el === null) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const upward = el.scrollTop < lastTop.current
    lastTop.current = el.scrollTop
    if (smoothTarget.current !== null) {
      if (!upward && el.scrollTop < smoothTarget.current - 1 && distanceToBottom > 1) return
      smoothTarget.current = null
      if (!upward && distanceToBottom > 1) el.scrollTop = el.scrollHeight
    }
    if (upward && distanceToBottom > 48) {
      setPausedForTurn(lastUserTurn)
    } else if (distanceToBottom <= 28) {
      setPausedForTurn(null)
    }
  }, [lastUserTurn])

  const scrollToBottom = useCallback((smooth: boolean) => {
    setPausedForTurn(null)
    const el = threadScrollRef.current
    if (el === null) return
    if (
      smooth &&
      typeof el.scrollTo === 'function' &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      lastTop.current = el.scrollTop
      smoothTarget.current = el.scrollHeight - el.clientHeight
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
    }
  }, [])

  // 仅当用户停留在底部时跟随新内容自动滚动；用户向上翻看历史时绝不强行拽回底部
  useEffect(() => {
    if (!threadOpen || smoothTarget.current !== null || showScrollToBottom) return
    const el = threadScrollRef.current
    if (el !== null) {
      el.scrollTop = el.scrollHeight
      lastTop.current = el.scrollTop
    } else {
      endRef.current?.scrollIntoView?.({ block: 'end' })
    }
  }, [entries, records, busy, pendingApproval, threadOpen, isFeed, showScrollToBottom])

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
    [images, setImages],
  )

  // 画布/任意位置粘贴图片都交给当前 Agent 输入框;不覆盖纯文本粘贴，运行中/只读时不接收
  useEffect(() => {
    if (isSidebar || busy || locked) return
    const onPaste = (event: ClipboardEvent) => {
      if (event.target instanceof Element && event.target.closest('.composer-shell') !== null) {
        return
      }
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages, busy, isSidebar, locked])

  const supportsMentions = canvasElements !== undefined
  const composerBlocked = busy || harness.preparing || locked || pendingApproval !== null
  const inlineTrigger = composerBlocked ? null : detectInlineTrigger(input, supportsMentions, caret)
  const triggerKey = inlineTriggerKey(inlineTrigger)
  const inlineActive = inlineTrigger !== null && dismissedTriggerKey !== triggerKey
  const effectivePopupMode: ComposerPopupMode = composerBlocked
    ? 'closed'
    : popupMode !== 'closed'
      ? popupMode
      : inlineActive
        ? inlineTrigger.kind
        : 'closed'

  const handlePopupModeChange = useCallback(
    (next: ComposerPopupMode) => {
      if (next === 'closed' && triggerKey !== null) {
        setDismissedTriggerKey(triggerKey)
      } else if (next !== 'closed') {
        setDismissedTriggerKey(null)
      }
      setPopupMode(next)
    },
    [triggerKey],
  )

  // 从实时 canvasElements 派生提及胶囊：节点删除自动清理、节点改名自动同步
  const mentionedElements = useMemo<readonly MentionedElementRef[]>(() => {
    if (mentionedElementIds.length === 0 || canvasElements === undefined) return []
    const byId = new Map(canvasElements.map((item) => [item.id, item]))
    const live: MentionedElementRef[] = []
    for (const id of mentionedElementIds) {
      const found = byId.get(id)
      if (found !== undefined) live.push(found)
    }
    return live
  }, [canvasElements, mentionedElementIds])

  const mentionedIdSet = useMemo(
    () => new Set(mentionedElements.map((item) => item.id)),
    [mentionedElements],
  )

  const handleToggleMention = useCallback(
    (element: MentionedElementRef) => {
      setMentionedElementIds((current) => {
        // 内联键入 `@` 选中已挂载元素时保持幂等不误删；通过 `+` 菜单切换则支持增删切换
        if (inlineActive && popupMode === 'closed') {
          return current.includes(element.id) ? current : [...current, element.id]
        }
        return current.includes(element.id)
          ? current.filter((id) => id !== element.id)
          : [...current, element.id]
      })
      if (inlineActive && inlineTrigger !== null) {
        restoreRef.current = inlineTrigger.startIndex
        setInput((current) => stripInlineTrigger(current, inlineTrigger))
      }
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      composerInputRef.current?.focus()
    },
    [
      composerInputRef,
      restoreRef,
      inlineActive,
      inlineTrigger,
      popupMode,
      setInput,
      setMentionedElementIds,
    ],
  )

  const handleSelectSkill = useCallback(
    (skill: CanvasSkill) => {
      setActiveSkill(skill)
      if (inlineActive && inlineTrigger !== null) {
        restoreRef.current = inlineTrigger.startIndex
        setInput((current) => stripInlineTrigger(current, inlineTrigger))
      }
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      composerInputRef.current?.focus()
    },
    [composerInputRef, restoreRef, inlineActive, inlineTrigger, setInput, setActiveSkill],
  )

  const handleHoverMention = useCallback(
    (id: string | null) => {
      const highlight = onHoverHighlight ?? deps.onHighlight
      highlight(id === null ? [] : [id])
    },
    [deps, onHoverHighlight],
  )

  const handleRetry = useCallback(async () => {
    setPausedForTurn(null)
    await retry()
  }, [retry])

  const handleSubmit = (suggestion?: string) => {
    if (pendingApproval !== null || locked || harness.preparing || attachment.reading) return
    if (busy) {
      if (input.trim() === '') return
      if (steer(input)) {
        setInput('')
        setPopupMode('closed')
      }
      return
    }
    const composed = composePromptWithContext({
      text: suggestion ?? input,
      skill: activeSkill,
      mentionedElements,
    })
    if (composed === '' && images.length === 0 && !attachment.file) return
    const outgoing = prepareSubmission(composed)
    if (outgoing === null) return
    const title = suggestion ?? input.trim()
    const activeMentionIds = mentionedElements.map((item) => item.id)
    const token = (submitTokenRef.current += 1)
    onMentionedIdsChange?.(activeMentionIds)
    void send(outgoing.text, images, () => {
      outgoing.consume()
      if (title && !entries.some((entry) => entry.kind === 'user')) onFirstPrompt?.(title)
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      setImageError(null)
      setThreadOpen(true)
    }).finally(() => {
      if (submitTokenRef.current === token) {
        onMentionedIdsChange?.([])
      }
    })
  }

  // 旧指令已在其他入口提交，不能把正在编辑的本轮文件自动附在旧指令上。
  const queueBlocked = composerBlocked || attachment.reading || attachment.file !== null
  // 首页命令行提交后把 prompt 带入 dock:仅在挂载后自动执行一次
  const initialConsumed = useRef(false)
  useEffect(() => {
    if (initialPrompt === undefined || initialConsumed.current || queueBlocked) return
    initialConsumed.current = true
    setThreadOpen(true)
    void send(initialPrompt, initialImages)
    onPromptConsumed?.()
  }, [initialPrompt, initialImages, queueBlocked, send, onPromptConsumed])

  // 编辑器底部 composer 的指令:面板已在 feed 中挂载,直接复用同一套对话状态
  useEffect(() => {
    if (!externalPrompt || queueBlocked) return
    // 放到下一拍,避免在 effect 同步 setState 触发级联渲染
    const timer = window.setTimeout(() => {
      setThreadOpen(true)
      void send(externalPrompt.text, externalPrompt.images ?? [], onExternalPromptConsumed)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [externalPrompt, queueBlocked, send, onExternalPromptConsumed])

  // sidebar 模式下将消息与工具执行按原始指令分组，重试轮次并入对应用户指令下
  const sidebarTurns = useMemo(() => {
    if (!isSidebar) return []
    interface TurnBucket {
      readonly key: string
      readonly turnIds: string[]
      readonly entries: ChatEntry[]
      readonly records: ExecutionRecordEntry[]
      readonly episodes: string[]
      readonly recordsByEpisode: Map<string, ExecutionRecordEntry[]>
    }
    const buckets: TurnBucket[] = []
    const byBucketKey = new Map<string, TurnBucket>()
    const turnToBucket = new Map<string, string>()
    const episodeToBucket = new Map<string, string>()
    const userTurnIds = new Set<string>()
    for (const entry of entries) {
      if (entry.kind === 'user' && entry.turnId !== undefined) {
        userTurnIds.add(entry.turnId)
      }
    }
    const ensureBucket = (key: string): TurnBucket => {
      const existing = byBucketKey.get(key)
      if (existing !== undefined) return existing
      const created: TurnBucket = {
        key,
        turnIds: [],
        entries: [],
        records: [],
        episodes: [],
        recordsByEpisode: new Map(),
      }
      byBucketKey.set(key, created)
      buckets.push(created)
      return created
    }

    let currentInstructionKey: string | null = null
    for (const entry of entries) {
      let bucketKey: string
      if (entry.turnId !== undefined) {
        const mapped = turnToBucket.get(entry.turnId)
        if (mapped !== undefined) {
          bucketKey = mapped
        } else if (entry.kind === 'user' || userTurnIds.has(entry.turnId)) {
          bucketKey = entry.turnId
          currentInstructionKey = entry.turnId
          turnToBucket.set(entry.turnId, bucketKey)
        } else if (currentInstructionKey !== null) {
          bucketKey = currentInstructionKey
          turnToBucket.set(entry.turnId, bucketKey)
        } else {
          bucketKey = entry.turnId
          turnToBucket.set(entry.turnId, bucketKey)
        }
      } else {
        bucketKey = '__orphan__'
      }
      const bucket = ensureBucket(bucketKey)
      if (entry.turnId !== undefined && !bucket.turnIds.includes(entry.turnId)) {
        bucket.turnIds.push(entry.turnId)
      }
      bucket.entries.push(entry)
    }

    for (const record of records) {
      let bucketKey =
        record.turnId !== undefined
          ? turnToBucket.get(record.turnId)
          : episodeToBucket.get(record.episode)
      if (bucketKey === undefined) {
        const group = instructionEpisodes?.[record.episode]
        if (group !== undefined) {
          for (const sibling of group) {
            const matched = episodeToBucket.get(sibling)
            if (matched !== undefined) {
              bucketKey = matched
              break
            }
          }
        }
      }
      if (
        bucketKey === undefined &&
        record.turnId !== undefined &&
        !userTurnIds.has(record.turnId) &&
        currentInstructionKey !== null
      ) {
        bucketKey = currentInstructionKey
      }
      if (bucketKey === undefined) {
        bucketKey = record.turnId ?? `__ep__${record.episode}`
      }
      if (record.turnId !== undefined && !turnToBucket.has(record.turnId)) {
        turnToBucket.set(record.turnId, bucketKey)
      }
      episodeToBucket.set(record.episode, bucketKey)
      const bucket = ensureBucket(bucketKey)
      if (record.turnId !== undefined && !bucket.turnIds.includes(record.turnId)) {
        bucket.turnIds.push(record.turnId)
      }
      bucket.records.push(record)
      if (!bucket.episodes.includes(record.episode)) bucket.episodes.push(record.episode)
      const epGroup = bucket.recordsByEpisode.get(record.episode)
      if (epGroup !== undefined) epGroup.push(record)
      else bucket.recordsByEpisode.set(record.episode, [record])
    }
    return buckets
  }, [entries, records, isSidebar, instructionEpisodes])

  // Agent 回复里与本轮工具结果原文重复的部分不再渲染(issue #163)。
  // 右侧协作舱与全屏对话视图复用同一会话源,两处按同一份对照表取舍,行为一致。
  const replyTexts = useMemo(() => replyDisplayTexts(entries, records), [entries, records])
  // 去重后无内容可显示的回复不渲染(dock / feed 形态的消息流)
  const visibleEntries = useMemo(
    () => entries.filter((entry) => entry.kind !== 'agent-text' || replyTexts.get(entry.id) !== ''),
    [entries, replyTexts],
  )
  const activeTurnId = useMemo(
    () => (busy ? (harnessActiveTurnId ?? deriveActiveTurnId(entries, records, busy)) : undefined),
    [entries, records, busy, harnessActiveTurnId],
  )
  const liveStatus = useMemo(
    () => deriveLiveExecutionStatus(records, { busy, activeTurnId }),
    [records, busy, activeTurnId],
  )
  // 最多只有一个 turn 渲染 exec-live-status，确保运行中 DOM 节点数恒为 1（issue #197）
  const liveTurnKey = useMemo(() => {
    if (!isSidebar || liveStatus === null) return null
    const byEpisode = sidebarTurns.find((turn) => turn.episodes.includes(liveStatus.episode))
    if (byEpisode !== undefined) return byEpisode.key
    if (liveStatus.turnId !== undefined) {
      const matched = sidebarTurns.find((turn) => turn.turnIds.includes(liveStatus.turnId!))
      if (matched !== undefined) return matched.key
    }
    return null
  }, [isSidebar, liveStatus, sidebarTurns])

  const latest = !busy && canRetry ? latestTurnError(entries) : null
  const draft = mindmapRecoveryDraft(latest ?? undefined, records)
  const retryTarget = draft && input ? null : latest
  const simplify = draft ? () => setInput(draft) : undefined
  const isEmpty = entries.length === 0 && records.length === 0
  const isMock = modeLabel.toLowerCase().includes('mock')

  useEffect(() => {
    if (!focusedEpisode || panelRootRef.current === null) return
    const target = Array.from(
      panelRootRef.current.querySelectorAll<HTMLElement>('[data-testid="exec-episode-summary"]'),
    ).find((node) => node.getAttribute('data-episode') === focusedEpisode.episode)
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [focusedEpisode])

  return (
    <section
      ref={panelRootRef}
      className={isFeed ? 'agent-feed' : isSidebar ? 'agent-sidebar-panel' : 'agent-dock'}
      aria-label="Agent 面板"
    >
      {isEmpty && isSidebar && (
        <div className="sidebar-agent-empty" data-testid="drawer-agent-empty">
          <div className="sidebar-agent-empty-orb">
            <SparklesIcon size={20} />
          </div>
          <strong>AI 助手</strong>
          <p>在这里直接描述你想生成的图形、流程或修改要求，画布会实时响应。</p>
          <div className="sidebar-agent-chips">
            {SUGGESTIONS.map((suggestion) => {
              const SuggestionIcon = suggestion.icon
              return (
                <button
                  key={suggestion.title}
                  type="button"
                  className="dock-suggestion"
                  disabled={composerBlocked || attachment.reading}
                  onClick={() => handleSubmit(suggestion.prompt)}
                >
                  <SuggestionIcon size={13} />
                  {suggestion.title}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {!isEmpty && (isFeed || isSidebar || threadOpen) && (
        <div
          ref={isSidebar || isFeed ? threadScrollRef : undefined}
          onScroll={isSidebar || isFeed ? handleThreadScroll : undefined}
          className={isFeed ? 'feed-thread' : isSidebar ? 'sidebar-thread' : 'agent-thread'}
        >
          <div
            ref={!isSidebar && !isFeed ? threadScrollRef : undefined}
            onScroll={!isSidebar && !isFeed ? handleThreadScroll : undefined}
            className={
              isFeed
                ? 'feed-thread-inner'
                : isSidebar
                  ? 'sidebar-thread-inner'
                  : 'agent-thread-scroll'
            }
          >
            {isSidebar ? (
              <div className="sidebar-turn-stream" aria-label="消息流">
                {sidebarTurns.map((turn) => {
                  const userAndThinking = turn.entries.filter(
                    (entry) => entry.kind === 'user' || entry.kind === 'agent-thinking',
                  )
                  const replyAndErrors = turn.entries.filter(
                    (entry) => entry.kind === 'agent-text' || entry.kind === 'error',
                  )
                  // 去重后无内容可显示的回复不占位:整条都是工具结果原文时不留空的消息列表
                  const visibleReplies = replyAndErrors.filter(
                    (entry) => entry.kind !== 'agent-text' || replyTexts.get(entry.id) !== '',
                  )
                  const isLiveTurn = liveStatus !== null && liveTurnKey === turn.key

                  return (
                    <div key={turn.key} className="sidebar-turn-group">
                      {userAndThinking.length > 0 && (
                        <ol className="message-list">
                          {userAndThinking.map((entry) =>
                            renderEntryNode(entry, handleRetry, false, replyTexts),
                          )}
                        </ol>
                      )}
                      {turn.records.length > 0 && (
                        <div className="sidebar-turn-tools" aria-label="执行记录">
                          {turn.episodes.map((ep) => {
                            if (isLiveTurn && liveStatus.episode === ep) {
                              return (
                                <LiveExecutionStatusRow
                                  key={`live-${ep}`}
                                  status={liveStatus}
                                  latestFailure={findLatestLiveFailure(turn.records, {
                                    turnId: liveStatus.turnId,
                                    episode: liveStatus.episode,
                                  })}
                                />
                              )
                            }
                            const epRecords = turn.recordsByEpisode.get(ep) ?? []
                            // 编号按全局 episode 顺序；未登记的 episode 回退到本轮顺序，避免显示「指令 0」。
                            const globalIndex = episodes.indexOf(ep)
                            const episodeNumber =
                              globalIndex >= 0 ? globalIndex + 1 : turn.episodes.indexOf(ep) + 1
                            return (
                              <EpisodeExecutionGroup
                                key={ep}
                                episode={ep}
                                episodeNumber={episodeNumber}
                                records={epRecords}
                                onHighlight={deps.onHighlight}
                                elementLabels={elementLabels}
                                isReverted={revertedEpisodes?.has(ep) ?? false}
                                onRevertEpisode={onRevertEpisode}
                                onTransientHighlight={onTransientHighlight}
                                onTransientFocus={onTransientFocus}
                                onTransientBlur={onTransientBlur}
                                focusNonce={
                                  focusedEpisode?.episode === ep ? focusedEpisode.nonce : undefined
                                }
                                inline
                              />
                            )
                          })}
                        </div>
                      )}
                      {visibleReplies.length > 0 && (
                        <ol className="message-list">
                          {visibleReplies.map((entry) =>
                            renderEntryNode(
                              entry,
                              handleRetry,
                              entry === retryTarget,
                              replyTexts,
                              onOpenProviderSettings,
                              entry === latest ? simplify : undefined,
                            ),
                          )}
                        </ol>
                      )}
                    </div>
                  )
                })}
                {busy && liveStatus === null && (
                  <div className="typing-row sidebar-typing">
                    <span className="typing-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    Agent 正在执行…
                  </div>
                )}
              </div>
            ) : (
              <>
                {(visibleEntries.length > 0 || busy) && (
                  <ol className="message-list" aria-label="消息流">
                    {visibleEntries.map((entry) =>
                      renderEntryNode(
                        entry,
                        handleRetry,
                        entry === retryTarget,
                        replyTexts,
                        onOpenProviderSettings,
                        entry === latest ? simplify : undefined,
                      ),
                    )}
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
                )}

                {isFeed && canvasSlot}

                <ExecutionLog
                  records={records}
                  episodes={episodes}
                  onHighlight={deps.onHighlight}
                  elementLabels={elementLabels}
                  revertedEpisodes={revertedEpisodes}
                  onRevertEpisode={onRevertEpisode}
                  busy={busy}
                  activeTurnId={activeTurnId}
                  onTransientHighlight={onTransientHighlight}
                  onTransientFocus={onTransientFocus}
                  onTransientBlur={onTransientBlur}
                />
              </>
            )}
            <div ref={endRef} />
          </div>
        </div>
      )}

      {pendingApproval && (
        <div className="inline-delete" role="group" aria-label="待执行改动">
          <span>
            {pendingApproval.plan.deletes.length > 0
              ? formatDeletionCounts(countDeletions(pendingApproval.plan.deletes))
              : (pendingApproval.reasonLabel ?? '请确认待执行的改动')}
            {pendingApproval.plan.deletes.length > 0 && pendingApproval.selectionWarning && (
              <small style={{ display: 'block', overflowWrap: 'anywhere' }}>
                {pendingApproval.selectionWarning}
              </small>
            )}
          </span>
          <button type="button" onClick={() => harness.rejectPendingTool()}>
            取消
          </button>
          <button type="button" onClick={() => harness.approvePendingTool()}>
            批准
          </button>
        </div>
      )}
      <form
        className="agent-composer"
        onSubmit={(event) => {
          event.preventDefault()
          handleSubmit()
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault()
            if (!busy && !locked) event.currentTarget.dataset.dragging = 'true'
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            delete event.currentTarget.dataset.dragging
        }}
        onDrop={(event) => {
          delete event.currentTarget.dataset.dragging
          if (busy || locked) return
          const files = imageFilesFromTransfer(event.dataTransfer)
          if (files.length === 0) return
          event.preventDefault()
          void addImages(files)
        }}
      >
        {showScrollToBottom && !isEmpty && threadOpen && (
          <div className="scroll-to-bottom-wrap">
            <button
              type="button"
              className="scroll-to-bottom-btn"
              data-testid="scroll-to-bottom-btn"
              onClick={() => scrollToBottom(true)}
            >
              回到底部 ↓
            </button>
          </div>
        )}

        {!isSidebar && (
          <div className="composer-head">
            <div className="agent-orb">
              <SparklesIcon size={16} />
            </div>
            <div className="composer-title">
              <strong>Agent</strong>
              <span>{isMock ? 'Mock · 离线演示模式' : `${modeLabel} · 实时模型`}</span>
            </div>
            {showModeSelect && modeOptions !== undefined && modeOptions.length > 1 && (
              <ModeSelect
                className="composer-mode"
                options={modeOptions}
                value={activeMode ?? modeOptions[0]?.value ?? ''}
                onChange={(next) => onModeChange?.(next)}
                busy={busy || locked}
                fallbackLabel={modeLabel}
              />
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
        )}

        {isEmpty && !isFeed && !isSidebar && (
          <div className="dock-suggestions">
            {SUGGESTIONS.map((suggestion) => {
              const SuggestionIcon = suggestion.icon
              return (
                <button
                  key={suggestion.title}
                  type="button"
                  className="dock-suggestion"
                  disabled={composerBlocked || attachment.reading}
                  onClick={() => handleSubmit(suggestion.prompt)}
                >
                  <SuggestionIcon size={13} />
                  {suggestion.title}
                </button>
              )
            })}
          </div>
        )}

        <WorkbenchControls
          model={modelControls}
          effort={thinkingEffort}
          onEffort={onThinkingEffortChange}
          writeMode={writeMode}
          onWriteMode={onWriteModeChange}
          disabled={busy}
        />

        <div className="composer-shell">
          {attachment.view}
          <ContextChipsRail
            activeSkill={activeSkill}
            onRemoveSkill={() => setActiveSkill(null)}
            mentionedElements={mentionedElements}
            onRemoveMention={(id) =>
              setMentionedElementIds((current) => current.filter((itemId) => itemId !== id))
            }
            onHoverElement={handleHoverMention}
            selectedCount={selectedCount}
          />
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
          {pendingSteers.length > 0 && (
            <div
              className="composer-steer-rail"
              data-testid="pending-steers-rail"
              aria-label="待生效纠偏"
            >
              {pendingSteers.map((item, idx) => (
                <span key={`${item}-${idx}`} className="composer-steer-chip">
                  待生效纠偏：{item}
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={composerInputRef}
            aria-label="指令输入"
            data-agent-input
            className="composer-input"
            rows={1}
            value={input}
            onSelect={(event) =>
              setSelection({
                value: event.currentTarget.value,
                caret: event.currentTarget.selectionStart,
              })
            }
            onChange={(event) => {
              setSelection({
                value: event.currentTarget.value,
                caret: event.currentTarget.selectionStart,
              })
              setDismissedTriggerKey(null)
              setInput(event.target.value)
            }}
            onPaste={(event) => {
              if (busy || locked) return
              const files = imageFilesFromTransfer(event.clipboardData)
              if (files.length === 0) return
              event.preventDefault()
              void addImages(files)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (contextControlRef.current?.handleEditorKeyDown(event) === true) {
                return
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                handleSubmit()
              }
            }}
            placeholder={
              pendingApproval !== null
                ? '请先确认或取消删除'
                : busy
                  ? '生成中，可补充要求…'
                  : (activeSkill?.placeholder ??
                    (isSidebar
                      ? '输入指令，输入 @ 引用画布元素，或 / 选择技能…'
                      : '描述想创建的画布内容，输入 / 选择技能或粘贴图片…'))
            }
            disabled={locked || pendingApproval !== null}
          />
          <div className="composer-actions">
            <AddContextControl
              onAttachText={attachment.open}
              ref={contextControlRef}
              mode={effectivePopupMode}
              onModeChange={handlePopupModeChange}
              disabled={composerBlocked}
              canUploadImages={images.length < MAX_IMAGES}
              onPickImages={() => fileInputRef.current?.click()}
              {...(canvasElements !== undefined
                ? {
                    canvasElements,
                    mentionedIds: mentionedIdSet,
                    onToggleMention: handleToggleMention,
                    onHoverElement: handleHoverMention,
                  }
                : {})}
              activeSkillId={activeSkill?.id ?? null}
              onSelectSkill={handleSelectSkill}
              {...(onImportCanvasFile !== undefined
                ? { onImportCanvasFile: () => importInputRef.current?.click() }
                : {})}
              {...(onOpenMermaidStudio !== undefined ? { onOpenMermaidStudio } : {})}
              {...(inlineActive && inlineTrigger !== null && popupMode === 'closed'
                ? { inlineQuery: inlineTrigger.query }
                : {})}
              placement="up"
            />
            <button
              type="button"
              className="composer-btn"
              aria-label="添加图片"
              title="上传参考图片（也支持直接粘贴）"
              disabled={busy || locked || images.length >= MAX_IMAGES}
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon size={15} />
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
            <input
              ref={importInputRef}
              type="file"
              accept=".json,.repro.json,.mmd,.mermaid,application/json,text/plain"
              data-testid="agent-import-input"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) onImportCanvasFile?.(file)
              }}
            />
            <span className="composer-spacer" />
            {busy ? (
              <div className="composer-busy-actions">
                {pendingApproval === null && input.trim() !== '' && (
                  <button
                    type="submit"
                    className="composer-steer-btn"
                    data-testid="steer-send-btn"
                    aria-label="发送纠偏"
                    title="在下一步推理前注入实时纠偏，不强行中断当前轮"
                  >
                    发送纠偏
                  </button>
                )}
                <button
                  type="button"
                  className="send-btn stop-btn"
                  aria-label="停止"
                  onClick={stop}
                >
                  <StopIcon size={15} />
                </button>
              </div>
            ) : (
              <button
                type="submit"
                className="send-btn"
                aria-label="发送"
                disabled={
                  locked ||
                  harness.preparing ||
                  attachment.reading ||
                  (input.trim() === '' &&
                    !attachment.file &&
                    images.length === 0 &&
                    activeSkill === null &&
                    mentionedElements.length === 0)
                }
              >
                <SendIcon size={15} />
              </button>
            )}
          </div>
        </div>
        <div className="composer-hint">
          {locked ? (
            <span className="composer-notice">另一个标签页正在使用当前画布，当前页为只读</span>
          ) : notice !== null ? (
            <span className="composer-notice" role="status">
              {notice}
            </span>
          ) : composerShortcutHint !== undefined ? (
            <span data-testid="composer-shortcut-hint">{composerShortcutHint}</span>
          ) : null}
          <span className="composer-diagnostics-readout">
            {(!isSidebar || !modelControls) && (
              <span className="composer-model-readout" title={modeLabel}>
                {modeLabel}
              </span>
            )}
            {diagnostics.request !== undefined && (
              <TokenRing
                used={diagnostics.request.estimatedTokens}
                limit={diagnostics.request.contextWindow}
              />
            )}
            {diagnostics.compactionCount > 0 && (
              <span>· 已压缩 {diagnostics.compactionCount} 次</span>
            )}
          </span>
        </div>
      </form>
    </section>
  )
}
