/**
 * Agent 对话面板(M1 任务 4.1~4.3,规格 agent-panel,工作台协作舱升级)。
 *
 * 职责与边界:
 * - 支持三种视图形态: dock(底部浮层) / feed(宽屏对话流) / sidebar(工作台右侧同屏协作舱);
 * - 支持外部注入单一 UseAgentHarnessResult 控制器,实现右侧协作舱与对话流共享同一会话源;
 * - 渲染流式思考过程折叠块(agent-thinking)、Dry-Run 预览确认卡片、按轮次内嵌工具步骤、
 *   思考强度四档调节、自定义模型覆盖、Token 环形指示器与引用定位高亮。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAgentHarness, type UseAgentHarnessResult } from './useAgentHarness'
import { MAX_IMAGES, MAX_TOTAL_IMAGE_CHARS, imageFilesFromTransfer, readImageFile } from './images'
import type { AgentImage } from '../../shared/agent-runtime'
import type { ThinkingEffort } from '../runtime/providers/types'
import { ExecutionLog, RecordCard } from './ExecutionLog'
import { affectedIdsForEpisode, attributionKindForEpisode } from '../../canvas/attributionHighlight'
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
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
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

const THINKING_EFFORTS: readonly { readonly value: ThinkingEffort; readonly label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '轻量' },
  { value: 'medium', label: '标准' },
  { value: 'high', label: '深度' },
]

const MODEL_PRESETS = [
  'gpt-4o-mini',
  'gpt-4.1',
  'deepseek-chat',
  'deepseek-reasoner',
  'claude-sonnet-4-20250514',
]

interface ApplyModeOption {
  /** 该选项对应的执行前预览开关取值（true 为改动前先预览） */
  readonly preview: boolean
  readonly label: string
  /** 该模式生效时 Agent 改动画布的行为，用于悬停提示 */
  readonly description: string
  readonly testId: string
}

/**
 * 画布改动应用方式的两个选项。
 * 文案与行为说明只在这里定义一份，右侧协作舱与全屏专注对话视图共用，保证两处入口一致。
 * `preview-mode-toggle` 是既有定位器，保持挂在「改动前先预览」这一项上。
 */
const APPLY_MODE_GROUP_LABEL = 'Agent 改动画布的应用方式'
const APPLY_MODE_OPTIONS: readonly ApplyModeOption[] = [
  {
    preview: false,
    label: '自动应用',
    description: 'Agent 的改动直接写入画布',
    testId: 'auto-apply-mode-toggle',
  },
  {
    preview: true,
    label: '改动前先预览',
    description: 'Agent 修改画布前会先展示半透明预览并等待确认',
    testId: 'preview-mode-toggle',
  },
]

/** 悬停提示：已生效的选项说明当前模式，未生效的选项说明点击后会切换到哪种模式 */
function applyModeTitle(option: ApplyModeOption, active: boolean): string {
  return `${active ? '当前为' : '点击后切换为'}「${option.label}」：${option.description}`
}

export interface AgentPanelProps {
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
  /** 自定义模型覆盖名称与回调 */
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  /** 是否开启执行前 Dry-Run 预览确认 */
  readonly previewMode?: boolean
  readonly onPreviewModeChange?: (enabled: boolean) => void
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
  readonly entry: Extract<ChatEntry, { kind: 'error' }>
  readonly retry: () => Promise<void>
  readonly canRetry: boolean
  readonly onOpenProviderSettings?: () => void
}

/**
 * 消息流里的错误条目(issue #165)。
 * 供应商请求失败时 message 是 Runtime 编排好的固定格式,这里还原成「发生了什么 / 建议动作 / 服务端原文与状态码」,
 * 并提供「打开设置」(仅 401 / 403)、「复制错误详情」;其它 Runtime 错误仍按原文展示。
 * 「重试」按钮的出现条件与行为保持不变。
 */
function ErrorEntry({ entry, retry, canRetry, onOpenProviderSettings }: ErrorEntryProps) {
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
              {showRetry && (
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
}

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
          {entry.text !== '' && <div className="user-bubble">{entry.text}</div>}
        </div>
      </li>
    )
  }

  if (entry.kind === 'agent-thinking') {
    return (
      <li key={entry.id} className="message-row agent thinking-row">
        <div className="agent-avatar thinking-avatar">
          <SparklesIcon size={12} />
        </div>
        <div className="message-body">
          <details className="thinking-block" open={!entry.done} data-testid="thinking-block">
            <summary className="thinking-summary">
              <span className={`thinking-dot${entry.done ? ' is-done' : ''}`} aria-hidden="true" />
              <span>{entry.done ? `思考推理过程 (${entry.text.length} 字)` : '正在深度思考…'}</span>
            </summary>
            <div className="thinking-body">{entry.text}</div>
          </details>
        </div>
      </li>
    )
  }

  if (entry.kind === 'agent-text') {
    const text = replyTexts?.get(entry.id) ?? entry.text
    // 整条回复都是工具结果原文的重复:执行记录卡片里已有,不再渲染
    if (text === '') return null
    return (
      <li key={entry.id} className="message-row agent">
        <div className="agent-avatar">
          <BotIcon size={13} />
        </div>
        <div className="message-body">
          <div className="message-meta">Agent</div>
          <div className="agent-text">
            {text}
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
        <ErrorEntry
          entry={entry}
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
    previewMode: props.previewMode === true,
    imageMode: props.imageMode ?? 'native',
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
  thinkingEffort = 'off',
  onThinkingEffortChange,
  customModel = '',
  onCustomModelChange,
  previewMode = false,
  onPreviewModeChange,
  selectedCount = 0,
  canvasElements,
  onMentionedIdsChange,
  onHoverHighlight,
  onTransientHighlight,
  onTransientFocus,
  onTransientBlur,
  onImportCanvasFile,
  elementLabels,
  revertedEpisodes,
  onRevertEpisode,
  onOpenProviderSettings,
  onFocusCommandBar,
}: AgentPanelProps & { readonly harness: UseAgentHarnessResult }) {
  const isFeed = variant === 'feed'
  const isSidebar = variant === 'sidebar'
  const {
    entries,
    records,
    episodes,
    busy,
    send,
    steer,
    pendingSteers,
    retry,
    stop,
    canRetry,
    notice,
    diagnostics,
    pendingApproval,
    approvePendingTool,
    rejectPendingTool,
    locked,
  } = harness
  const [input, setInput] = useState('')
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [imageError, setImageError] = useState<string | null>(null)
  const [popupMode, setPopupMode] = useState<ComposerPopupMode>('closed')
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [mentionedElementIds, setMentionedElementIds] = useState<readonly string[]>([])
  const [rejectReason, setRejectReason] = useState('')
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false)
  const [draftCustomModel, setDraftCustomModel] = useState(customModel)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  const contextControlRef = useRef<AddContextControlHandle>(null)
  const modelWrapRef = useRef<HTMLDivElement>(null)
  const [mentionTurnTracker] = useState(() => {
    let lastIds: readonly string[] = []
    let token = 0
    return {
      begin(ids?: readonly string[]) {
        token += 1
        if (ids !== undefined) lastIds = ids
        return { token, ids: lastIds }
      },
      isCurrent(candidate: number) {
        return token === candidate
      },
    }
  })
  /** 消息/执行记录抽屉:发送时自动展开,用户可收起看画布 */
  const [threadOpen, setThreadOpen] = useState(true)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!modelPopoverOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (modelWrapRef.current?.contains(event.target as Node) === true) return
      setModelPopoverOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [modelPopoverOpen])

  // 新消息/执行记录/运行状态变化时滚到底部(jsdom 未实现 scrollIntoView 时安全跳过)
  useEffect(() => {
    if (!threadOpen || isFeed) return
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [entries, records, busy, pendingApproval, threadOpen, isFeed])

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
  const composerBlocked = busy || locked || pendingApproval !== null
  const inlineTrigger = composerBlocked ? null : detectInlineTrigger(input, supportsMentions)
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
        setInput((current) => stripInlineTrigger(current, inlineTrigger))
      }
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      composerInputRef.current?.focus()
    },
    [inlineActive, inlineTrigger, popupMode],
  )

  const handleSelectSkill = useCallback(
    (skill: CanvasSkill) => {
      setActiveSkill(skill)
      if (inlineActive && inlineTrigger !== null) {
        setInput((current) => stripInlineTrigger(current, inlineTrigger))
      }
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      composerInputRef.current?.focus()
    },
    [inlineActive, inlineTrigger],
  )

  const handleHoverMention = useCallback(
    (id: string | null) => {
      const highlight = onHoverHighlight ?? deps.onHighlight
      highlight(id === null ? [] : [id])
    },
    [deps, onHoverHighlight],
  )

  const handleRetryWithMentions = useCallback(async () => {
    const { token, ids: prevMentions } = mentionTurnTracker.begin()
    if (prevMentions.length > 0) {
      onMentionedIdsChange?.(prevMentions)
    }
    try {
      await retry()
    } finally {
      if (mentionTurnTracker.isCurrent(token)) {
        onMentionedIdsChange?.([])
      }
    }
  }, [mentionTurnTracker, onMentionedIdsChange, retry])

  const handleSubmit = () => {
    if (pendingApproval !== null) return
    if (busy) {
      const steerText = input.trim()
      if (steerText === '') return
      if (steer(steerText)) {
        setInput('')
        setPopupMode('closed')
      }
      return
    }
    const composed = composePromptWithContext({
      text: input,
      skill: activeSkill,
      mentionedElements,
    })
    if (composed === '' && images.length === 0) return
    const attached = images
    const activeMentionIds = mentionedElements.map((item) => item.id)
    const { token } = mentionTurnTracker.begin(activeMentionIds)
    onMentionedIdsChange?.(activeMentionIds)
    setInput('')
    setImages([])
    setActiveSkill(null)
    setMentionedElementIds([])
    setDismissedTriggerKey(null)
    setPopupMode('closed')
    setImageError(null)
    setThreadOpen(true)
    void send(composed, attached).finally(() => {
      if (mentionTurnTracker.isCurrent(token)) {
        onMentionedIdsChange?.([])
      }
    })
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

  // sidebar 模式下将消息与工具执行按 turn 交错编排,模拟 Cursor/Claude Code 流式步骤卡
  const sidebarTurns = useMemo(() => {
    if (!isSidebar) return []
    interface TurnBucket {
      readonly key: string
      readonly entries: ChatEntry[]
      readonly records: ExecutionRecordEntry[]
      readonly episodes: string[]
    }
    const buckets: TurnBucket[] = []
    const byTurn = new Map<string, TurnBucket>()
    const ensureBucket = (key: string): TurnBucket => {
      const existing = byTurn.get(key)
      if (existing !== undefined) return existing
      const created: TurnBucket = { key, entries: [], records: [], episodes: [] }
      byTurn.set(key, created)
      buckets.push(created)
      return created
    }

    for (const entry of entries) {
      const bucket = ensureBucket(entry.turnId ?? '__orphan__')
      bucket.entries.push(entry)
    }
    for (const record of records) {
      const key = record.turnId ?? `__ep__${record.episode}`
      const bucket = ensureBucket(key)
      bucket.records.push(record)
      if (!bucket.episodes.includes(record.episode)) bucket.episodes.push(record.episode)
    }
    return buckets
  }, [entries, records, isSidebar])

  // Agent 回复里与本轮工具结果原文重复的部分不再渲染(issue #163)。
  // 右侧协作舱与全屏对话视图复用同一会话源,两处按同一份对照表取舍,行为一致。
  const reportEpisodeHighlight = (episode: string) =>
    onTransientHighlight?.({
      ids: affectedIdsForEpisode(records, episode),
      origin: attributionKindForEpisode(records, episode),
    })
  const clearEpisodeHighlight = (episode: string) =>
    onTransientHighlight?.({ ids: [], origin: attributionKindForEpisode(records, episode) })
  const reportEpisodeFocus = (episode: string) =>
    onTransientFocus?.({
      ids: affectedIdsForEpisode(records, episode),
      origin: attributionKindForEpisode(records, episode),
    })

  const replyTexts = useMemo(() => replyDisplayTexts(entries, records), [entries, records])
  // 去重后无内容可显示的回复不渲染(dock / feed 形态的消息流)
  const visibleEntries = useMemo(
    () => entries.filter((entry) => entry.kind !== 'agent-text' || replyTexts.get(entry.id) !== ''),
    [entries, replyTexts],
  )

  const isEmpty = entries.length === 0 && records.length === 0
  const isMock = modeLabel.toLowerCase().includes('mock')

  return (
    <section
      className={isFeed ? 'agent-feed' : isSidebar ? 'agent-sidebar-panel' : 'agent-dock'}
      aria-label="Agent 面板"
    >
      {isEmpty && isSidebar && (
        <div className="sidebar-agent-empty" data-testid="drawer-agent-empty">
          <div className="sidebar-agent-empty-orb">
            <SparklesIcon size={20} />
          </div>
          <strong>对话与执行历史</strong>
          <p>在画布统一指令栏下达指令后，对话内容与每一步工具调用记录会实时同步到这里。</p>
          {onFocusCommandBar !== undefined && (
            <button
              type="button"
              className="dock-suggestion"
              data-testid="drawer-focus-command-bar-btn"
              onClick={onFocusCommandBar}
            >
              <SparklesIcon size={13} />
              前往画布指令栏
            </button>
          )}
        </div>
      )}

      {!isEmpty && (isFeed || isSidebar || threadOpen) && (
        <div className={isFeed ? 'feed-thread' : isSidebar ? 'sidebar-thread' : 'agent-thread'}>
          <div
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
                  const mutatedEp = turn.records.find(
                    (rec) =>
                      rec.status === 'success' &&
                      rec.result?.ok === true &&
                      rec.result.transaction !== undefined,
                  )?.episode
                  const isTurnReverted =
                    mutatedEp !== undefined && (revertedEpisodes?.has(mutatedEp) ?? false)

                  return (
                    <div key={turn.key} className="sidebar-turn-group">
                      {userAndThinking.length > 0 && (
                        <ol className="message-list">
                          {userAndThinking.map((entry) =>
                            renderEntryNode(
                              entry,
                              handleRetryWithMentions,
                              canRetry,
                              replyTexts,
                              onOpenProviderSettings,
                            ),
                          )}
                        </ol>
                      )}
                      {turn.records.length > 0 && (
                        <div className="sidebar-turn-tools" aria-label="执行记录">
                          {turn.episodes.map((ep) => {
                            const epRecords = turn.records.filter((r) => r.episode === ep)
                            // 编号按全局 episode 顺序,而非单 turn 内索引(每轮通常仅 1 个 episode);
                            // 未登记的 episode 回落到本轮顺序,避免显示「指令 0」。
                            const globalIndex = episodes.indexOf(ep)
                            const episodeNumber =
                              globalIndex >= 0 ? globalIndex + 1 : turn.episodes.indexOf(ep) + 1
                            return (
                              <div
                                key={ep}
                                className="exec-group inline-exec"
                                data-episode={ep}
                                data-testid="inline-exec-episode-group"
                              >
                                <header
                                  className="exec-group-header"
                                  data-testid="exec-episode-header"
                                  tabIndex={0}
                                  onMouseEnter={() => reportEpisodeHighlight(ep)}
                                  onMouseLeave={() => clearEpisodeHighlight(ep)}
                                  onFocus={() => reportEpisodeFocus(ep)}
                                  onBlur={(event) => {
                                    if (event.currentTarget.contains(event.relatedTarget)) return
                                    onTransientBlur?.()
                                  }}
                                >
                                  <span>指令 {episodeNumber}</span>
                                </header>
                                {epRecords.map((record) => (
                                  <RecordCard
                                    key={record.callId}
                                    record={record}
                                    onHighlight={deps.onHighlight}
                                    elementLabels={elementLabels}
                                  />
                                ))}
                              </div>
                            )
                          })}
                        </div>
                      )}
                      {visibleReplies.length > 0 && (
                        <ol className="message-list">
                          {visibleReplies.map((entry) =>
                            renderEntryNode(
                              entry,
                              handleRetryWithMentions,
                              canRetry,
                              replyTexts,
                              onOpenProviderSettings,
                            ),
                          )}
                        </ol>
                      )}
                      {mutatedEp !== undefined && onRevertEpisode !== undefined && (
                        <div className="sidebar-turn-footer">
                          {isTurnReverted ? (
                            <span className="exec-reverted-badge">本轮改动已撤回</span>
                          ) : (
                            <button
                              type="button"
                              className="exec-revert-btn"
                              onClick={() => onRevertEpisode(mutatedEp)}
                            >
                              撤回本轮 AI 改动
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
                {busy && (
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
                        handleRetryWithMentions,
                        canRetry,
                        replyTexts,
                        onOpenProviderSettings,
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

      {!isSidebar && pendingApproval !== null && (
        <div
          className={`dryrun-approval-card${pendingApproval.reason === 'destructive-delete' ? ' is-destructive' : ''}`}
          data-testid="dryrun-approval-card"
          data-approval-reason={pendingApproval.reason ?? 'preview'}
          role="region"
          aria-label={
            pendingApproval.reason === 'destructive-delete' ? '批量删除保护确认' : '执行前预览确认'
          }
        >
          <div className="dryrun-approval-head">
            <strong>
              {pendingApproval.reasonLabel ?? `待确认画布变更：${pendingApproval.call.toolName}`}
            </strong>
            <span>
              {pendingApproval.reason === 'destructive-delete'
                ? '涉及 3 个及以上元素，已自动拦截待确认'
                : '预览已叠加在画布上'}
            </span>
          </div>
          <div className="dryrun-approval-stats">
            {pendingApproval.plan.creates.length > 0 && (
              <span className="dryrun-badge kind-create">
                新增 {pendingApproval.plan.creates.length}
              </span>
            )}
            {pendingApproval.plan.updates.length > 0 && (
              <span className="dryrun-badge kind-update">
                修改 {pendingApproval.plan.updates.length}
              </span>
            )}
            {pendingApproval.plan.deletes.length > 0 && (
              <span className="dryrun-badge kind-delete">
                删除 {pendingApproval.plan.deletes.length}
              </span>
            )}
          </div>
          <input
            type="text"
            className="dryrun-reject-input"
            placeholder="如需拒绝，可输入调整说明（可选）…"
            value={rejectReason}
            onChange={(event) => setRejectReason(event.target.value)}
          />
          <div className="dryrun-approval-actions">
            <button
              type="button"
              className="dryrun-btn reject"
              data-testid="dryrun-reject-btn"
              onClick={() => {
                const reason = rejectReason
                setRejectReason('')
                rejectPendingTool(reason)
              }}
            >
              拒绝并调整
            </button>
            <button
              type="button"
              className="dryrun-btn approve"
              data-testid="dryrun-approve-btn"
              onClick={() => {
                setRejectReason('')
                approvePendingTool()
              }}
            >
              确认应用到画布
            </button>
          </div>
        </div>
      )}

      {!isSidebar && (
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
            if (busy || locked) return
            const files = imageFilesFromTransfer(event.dataTransfer)
            if (files.length === 0) return
            event.preventDefault()
            void addImages(files)
          }}
        >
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
                    disabled={busy || locked}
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

          {(onThinkingEffortChange !== undefined ||
            onCustomModelChange !== undefined ||
            onPreviewModeChange !== undefined) && (
            <div className="composer-controls-bar">
              {onThinkingEffortChange !== undefined && (
                <div className="thinking-effort-group" role="group" aria-label="思考强度">
                  <span className="thinking-effort-label">思考</span>
                  {THINKING_EFFORTS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      disabled={busy}
                      aria-pressed={thinkingEffort === item.value}
                      data-testid={`thinking-effort-${item.value}`}
                      className={`thinking-effort-btn${thinkingEffort === item.value ? ' active' : ''}`}
                      onClick={() => onThinkingEffortChange(item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
              {onPreviewModeChange !== undefined && (
                <div
                  className="composer-mode-switch"
                  role="group"
                  aria-label={APPLY_MODE_GROUP_LABEL}
                  data-testid="apply-mode-switch"
                >
                  {APPLY_MODE_OPTIONS.map((option) => {
                    // 生效中的模式带激活样式且 aria-pressed 为 true，另一项保持未激活
                    const active = option.preview === previewMode
                    return (
                      <button
                        key={option.testId}
                        type="button"
                        className={`composer-mode-option${active ? ' active' : ''}`}
                        aria-pressed={active}
                        data-testid={option.testId}
                        title={applyModeTitle(option, active)}
                        onClick={() => {
                          // 点击已生效的选项不重复回传，避免无意义的偏好写入
                          if (active) return
                          onPreviewModeChange(option.preview)
                        }}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              )}
              {onCustomModelChange !== undefined && (
                <div className="model-override-wrap" ref={modelWrapRef}>
                  <button
                    type="button"
                    className={`composer-pill-toggle${customModel !== '' ? ' active' : ''}`}
                    data-testid="model-config-trigger"
                    disabled={busy}
                    onClick={() => {
                      setModelPopoverOpen((prev) => {
                        const next = !prev
                        if (next) setDraftCustomModel(customModel)
                        return next
                      })
                    }}
                  >
                    {customModel !== '' ? `模型: ${customModel}` : '模型参数'}
                  </button>
                  {modelPopoverOpen && (
                    <div className="model-override-popover" data-testid="model-config-popover">
                      <div className="model-override-title">自定义模型标识</div>
                      <input
                        type="text"
                        className="model-override-input"
                        aria-label="自定义模型名称"
                        placeholder="留空则沿用环境变量默认模型"
                        value={draftCustomModel}
                        onChange={(event) => setDraftCustomModel(event.target.value)}
                      />
                      <div className="model-preset-chips">
                        {MODEL_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className="model-preset-chip"
                            onClick={() => {
                              setDraftCustomModel(preset)
                              onCustomModelChange(preset)
                              setModelPopoverOpen(false)
                            }}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <div className="model-override-actions">
                        <button
                          type="button"
                          onClick={() => {
                            setDraftCustomModel('')
                            onCustomModelChange('')
                            setModelPopoverOpen(false)
                          }}
                        >
                          恢复默认
                        </button>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            onCustomModelChange(draftCustomModel.trim())
                            setModelPopoverOpen(false)
                          }}
                        >
                          应用模型
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="composer-shell">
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
              rows={isSidebar ? 2 : 1}
              value={input}
              onChange={(event) => {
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
                  ? '请先在上方确认卡片中批准或拒绝待执行改动…'
                  : busy
                    ? 'Agent 运行中：输入补充要求可实时纠偏（Enter 发送纠偏）…'
                    : (activeSkill?.placeholder ??
                      (isSidebar
                        ? '输入指令，键入 @ 提及画布元素，或键入 / 选用画布技能…'
                        : '描述你想创建的画布内容，键入 / 选用技能或粘贴图片…'))
              }
              disabled={locked || pendingApproval !== null}
            />
            <div className="composer-actions">
              <AddContextControl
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
                accept=".json,.repro.json,application/json"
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
                    (input.trim() === '' &&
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
              <span>{modeLabel}</span>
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
      )}
    </section>
  )
}
