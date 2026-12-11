/**
 * 统一画布指令栏（issue #192）：全应用唯一的画布主 Agent 输入入口，挂载于 `WorkbenchShell.commandBar` 插槽。
 *
 * 三种工作形态：
 * 1. 空画布破冰卡（`isEmptyCanvas === true`，`command-bar-launcher`）：居中放大，含多行粘贴框、
 *    3 个破冰胶囊（「粘贴文本转流程/架构图」「一句话发散思维导图」「打开示例：含逻辑漏洞的订单状态流」）
 *    及底部一行模板快捷入口（「或从模板开始：流程图 · 架构图 · 思维导图」）；
 * 2. 底部常驻形态（`isEmptyCanvas === false`，`command-bar-docked`）：底部居中单行输入，可展开为多行；
 * 3. 选区跟随：画布存在选中元素时自动生成选区 Chip 并展示 `INLINE_QUICK_ACTIONS` 快捷胶囊；
 *    取消选择时自动移除选区 Chip，保留用户通过 `@` 手动添加的 Chip。
 */

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react'
import type { AgentImage } from '../../shared/agent-runtime'
import type { ThinkingEffort } from '../runtime/providers/types'
import {
  composePromptWithContext,
  type CanvasSkill,
  type MentionedElementRef,
} from '../skills/catalog'
import { INLINE_QUICK_ACTIONS, type InlineQuickAction } from '../skills/inlineQuickActions'
import {
  AddContextControl,
  ContextChipsRail,
  type AddContextControlHandle,
  type ComposerPopupMode,
} from './ContextComposerBar'
import { detectInlineTrigger, inlineTriggerKey, stripInlineTrigger } from './contextTrigger'
import { PaperclipIcon, SendIcon, SparklesIcon, StopIcon } from './icons'
import { MAX_IMAGES, MAX_TOTAL_IMAGE_CHARS, imageFilesFromTransfer, readImageFile } from './images'
import { LAUNCHER_PASTE_PROMPT_PREFIX } from './commandBarPrompt'
import { LiveExecutionStatusRow } from './ExecutionLog'
import { deriveActiveTurnId, deriveLiveExecutionStatus, findLatestLiveFailure } from './sessionView'
import type { UseAgentHarnessResult } from './useAgentHarness'

const LAUNCHER_PLACEHOLDER = '粘贴一段 PRD / OpenSpec / 会议纪要，或输入主题…'
const DOCKED_PLACEHOLDER = '描述修改或继续创作，键入 @ 提及元素，或 / 选用画布技能…'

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
  readonly preview: boolean
  readonly label: string
  readonly description: string
  readonly testId: string
}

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

function applyModeTitle(option: ApplyModeOption, active: boolean): string {
  return `${active ? '当前为' : '点击后切换为'}「${option.label}」：${option.description}`
}

function formatTokenCount(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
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

export interface CommandBarTemplateItem {
  readonly id: string
  readonly title: string
}

export interface CanvasCommandBarHandle {
  /** 聚焦统一指令栏的输入框 */
  focus(): void
  /** 将画布拖入的元素 ID 去重追加为手动 `@` 引用 Chip（issue #198） */
  addMentionIds(ids: readonly string[]): void
}

/** 指令栏当前有效引用 Chip 集合变化快照，供画布计算同源上下文光圈（issue #198） */
export interface ActiveContextRefsSnapshot {
  readonly hasChips: boolean
  readonly mentionedIds: readonly string[]
}

export interface CanvasCommandBarProps {
  readonly ref?: Ref<CanvasCommandBarHandle>
  /** 画布是否为 0 个元素：true 显示居中破冰卡，false 显示底部常驻指令栏 */
  readonly isEmptyCanvas: boolean
  readonly harness: UseAgentHarnessResult
  /** 当前画布选中元素 ID 列表，用于自动同步选区 Chip 与快捷动作胶囊 */
  readonly selectedIds: readonly string[]
  /** 当前画布所有可提及元素列表 */
  readonly canvasElements: readonly MentionedElementRef[]
  /** 同步本轮显式注入上下文的元素 ID（自动选区 Chip + 手动 `@` Chip） */
  readonly onMentionedIdsChange?: (ids: readonly string[]) => void
  /** 指令栏实时有效引用 Chip 集合变化回调，驱动画布上下文光圈（issue #198） */
  readonly onActiveContextRefsChange?: (refs: ActiveContextRefsSnapshot) => void
  /** 悬停 Chip 或 `@` 选项时的纯高亮回调 */
  readonly onHoverHighlight?: (ids: readonly string[]) => void
  /** 从 `+` 菜单导入画布文件 */
  readonly onImportCanvasFile?: (file: File) => void
  /** 破冰卡底部模板列表与点击回调 */
  readonly templates: readonly CommandBarTemplateItem[]
  readonly onUseTemplate: (templateId: string) => void
  /** 破冰卡「打开示例：含逻辑漏洞的订单状态流」回调 */
  readonly onOpenFlawedOrderSample: () => void
  readonly modeLabel?: string
  readonly composerShortcutHint?: string
  readonly thinkingEffort?: ThinkingEffort
  readonly onThinkingEffortChange?: (effort: ThinkingEffort) => void
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  readonly previewMode?: boolean
  readonly onPreviewModeChange?: (enabled: boolean) => void
  /** 离线演示模式下选区快捷动作的补充说明（仅用于悬停 title，不额外占高） */
  readonly quickActionHint?: string
  /**
   * 抽屉内的 AI 对话面板当前是否已挂载显示（issue #197）。
   * 抽屉关闭时由指令栏上方承载唯一 `data-testid="exec-live-status"`；
   * 抽屉展开时指令栏上方仍镜像显示同一进度，但改用 `command-bar-live-status` 避免 DOM 重复。
   */
  readonly liveStatusMirroredInDrawer?: boolean
}

export function CanvasCommandBar({
  ref,
  isEmptyCanvas,
  harness,
  selectedIds,
  canvasElements,
  onMentionedIdsChange,
  onActiveContextRefsChange,
  onHoverHighlight,
  onImportCanvasFile,
  templates,
  onUseTemplate,
  onOpenFlawedOrderSample,
  modeLabel = 'Mock 模式',
  composerShortcutHint,
  thinkingEffort = 'off',
  onThinkingEffortChange,
  customModel = '',
  onCustomModelChange,
  previewMode = false,
  onPreviewModeChange,
  quickActionHint,
  liveStatusMirroredInDrawer = false,
}: CanvasCommandBarProps) {
  const {
    entries,
    records,
    busy,
    activeTurnId: harnessActiveTurnId,
    send,
    steer,
    pendingSteers,
    stop,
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
  const [launcherHint, setLauncherHint] = useState<string | null>(null)
  const [multilineExpanded, setMultilineExpanded] = useState(false)
  const [popupMode, setPopupMode] = useState<ComposerPopupMode>('closed')
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [manualMentionIds, setManualMentionIds] = useState<readonly string[]>([])
  const [dismissedSelection, setDismissedSelection] = useState<{
    readonly key: string
    readonly ids: readonly string[]
  }>({ key: '', ids: [] })
  const [rejectReason, setRejectReason] = useState('')
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false)
  const [draftCustomModel, setDraftCustomModel] = useState(customModel)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const composerInputRef = useRef<HTMLTextAreaElement>(null)
  const contextControlRef = useRef<AddContextControlHandle>(null)
  const modelWrapRef = useRef<HTMLDivElement>(null)
  const pastedInLauncherRef = useRef(false)

  const [mentionTurnTracker] = useState(() => {
    let token = 0
    let lastIds: readonly string[] = []
    return {
      begin(ids?: readonly string[]) {
        token += 1
        if (ids !== undefined) lastIds = [...ids]
        return { token, ids: lastIds }
      },
      isCurrent(candidate: number) {
        return token === candidate
      },
      lastIds() {
        return lastIds
      },
    }
  })

  // 退出空画布破冰卡形态时立即清理粘贴标记，避免形态切换后残留误加转图前缀
  useEffect(() => {
    if (!isEmptyCanvas) {
      pastedInLauncherRef.current = false
    }
  }, [isEmptyCanvas])

  useImperativeHandle(ref, () => ({
    focus: () => {
      composerInputRef.current?.focus()
    },
    addMentionIds: (ids: readonly string[]) => {
      if (ids.length === 0) return
      setManualMentionIds((current) => {
        const next = [...current]
        let changed = false
        for (const id of ids) {
          if (!next.includes(id)) {
            next.push(id)
            changed = true
          }
        }
        return changed ? next : current
      })
    },
  }))

  useEffect(() => {
    if (!modelPopoverOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (modelWrapRef.current?.contains(event.target as Node) === true) return
      setModelPopoverOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [modelPopoverOpen])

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

  // 画布任意位置粘贴图片时交给统一指令栏；运行中或只读时不拦截
  useEffect(() => {
    if (busy || locked) return
    const onPaste = (event: ClipboardEvent) => {
      if (event.target instanceof Element && event.target.closest('.canvas-command-bar') !== null) {
        return
      }
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages, busy, locked])

  const elementById = useMemo(
    () => new Map(canvasElements.map((item) => [item.id, item])),
    [canvasElements],
  )

  // 手动 `@` 添加的 Chip（取消画布选区时保留；仅在元素被删除时自动清理）
  const manualMentionedElements = useMemo<readonly MentionedElementRef[]>(() => {
    if (manualMentionIds.length === 0) return []
    const live: MentionedElementRef[] = []
    for (const id of manualMentionIds) {
      const found = elementById.get(id)
      if (found !== undefined) live.push(found)
    }
    return live
  }, [elementById, manualMentionIds])

  const manualMentionIdSet = useMemo(
    () => new Set(manualMentionedElements.map((item) => item.id)),
    [manualMentionedElements],
  )

  // 画布选区自动跟随生成的 Chip（取消选择时立即移除；与手动 `@` 去重）
  const selectionKey = selectedIds.join(',')
  const activeDismissedIds = useMemo(
    () => (dismissedSelection.key === selectionKey ? new Set(dismissedSelection.ids) : new Set()),
    [dismissedSelection, selectionKey],
  )

  const autoSelectionElements = useMemo<readonly MentionedElementRef[]>(() => {
    if (selectedIds.length === 0) return []
    const live: MentionedElementRef[] = []
    const seen = new Set<string>()
    for (const id of selectedIds) {
      if (seen.has(id) || manualMentionIdSet.has(id) || activeDismissedIds.has(id)) continue
      const found = elementById.get(id)
      if (found !== undefined) {
        seen.add(id)
        live.push(found)
      }
    }
    return live
  }, [activeDismissedIds, elementById, manualMentionIdSet, selectedIds])

  // 提交时实际带给 Harness 的全部引用元素（选区 Chip + 手动 `@` Chip，去重保序）
  const effectiveReferencedElements = useMemo<readonly MentionedElementRef[]>(
    () => [...autoSelectionElements, ...manualMentionedElements],
    [autoSelectionElements, manualMentionedElements],
  )

  // 实时同步指令栏当前有效 Chip 集合，驱动画布上下文光圈与 Harness 同源计算（issue #198）
  const effectiveReferencedIds = useMemo(
    () => effectiveReferencedElements.map((item) => item.id),
    [effectiveReferencedElements],
  )
  useEffect(() => {
    onActiveContextRefsChange?.({
      hasChips: effectiveReferencedIds.length > 0,
      mentionedIds: effectiveReferencedIds,
    })
  }, [effectiveReferencedIds, onActiveContextRefsChange])

  const composerBlocked = busy || locked || pendingApproval !== null
  const inlineTrigger = composerBlocked ? null : detectInlineTrigger(input, true)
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

  const handleToggleMention = useCallback(
    (element: MentionedElementRef) => {
      setManualMentionIds((current) => {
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

  const handleHoverElement = useCallback(
    (id: string | null) => {
      onHoverHighlight?.(id === null ? [] : [id])
    },
    [onHoverHighlight],
  )

  const handleDismissSelectionChip = useCallback(
    (id: string) => {
      setDismissedSelection((prev) => {
        const base = prev.key === selectionKey ? prev.ids : []
        if (base.includes(id)) return prev
        return { key: selectionKey, ids: [...base, id] }
      })
    },
    [selectionKey],
  )

  const dispatchPrompt = useCallback(
    (
      promptText: string,
      attachedImages: readonly AgentImage[],
      referencedElements: readonly MentionedElementRef[],
    ) => {
      const activeIds = referencedElements.map((item) => item.id)
      const { token } = mentionTurnTracker.begin(activeIds)
      onMentionedIdsChange?.(activeIds)
      setInput('')
      pastedInLauncherRef.current = false
      setImages([])
      setActiveSkill(null)
      setManualMentionIds([])
      setDismissedTriggerKey(null)
      setPopupMode('closed')
      setImageError(null)
      setLauncherHint(null)
      setMultilineExpanded(false)
      void send(promptText, attachedImages).finally(() => {
        if (mentionTurnTracker.isCurrent(token)) {
          onMentionedIdsChange?.([])
        }
      })
    },
    [mentionTurnTracker, onMentionedIdsChange, send],
  )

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
    const trimmed = input.trim()
    // 仅当用户在破冰卡内粘贴文本或输入多行结构化文本时自动拼接转图前缀；
    // 短单行普通指令原样发送，且统一经 composePromptWithContext 保留技能前缀与元素提及头（issue #192 / #165）
    const shouldPrependLauncherPaste =
      isEmptyCanvas && trimmed !== '' && (pastedInLauncherRef.current || input.includes('\n'))
    const effectiveText = shouldPrependLauncherPaste
      ? `${LAUNCHER_PASTE_PROMPT_PREFIX}${trimmed}`
      : input
    const composed = composePromptWithContext({
      text: effectiveText,
      skill: activeSkill,
      mentionedElements: effectiveReferencedElements,
    })
    if (composed === '' && images.length === 0) return
    dispatchPrompt(composed, images, effectiveReferencedElements)
  }

  const handleQuickAction = (action: InlineQuickAction) => {
    if (composerBlocked) return
    const composed = composePromptWithContext({
      text: action.prompt,
      mentionedElements: effectiveReferencedElements,
    })
    dispatchPrompt(composed, [], effectiveReferencedElements)
  }

  const handleLauncherPastePill = () => {
    if (composerBlocked) return
    const trimmed = input.trim()
    if (trimmed !== '') {
      const composed = composePromptWithContext({
        text: `${LAUNCHER_PASTE_PROMPT_PREFIX}${trimmed}`,
        skill: activeSkill,
        mentionedElements: effectiveReferencedElements,
      })
      dispatchPrompt(composed, images, effectiveReferencedElements)
      return
    }
    setLauncherHint('请在上方粘贴一段 PRD / OpenSpec / 会议纪要，按 Enter 立即生成结构图')
    composerInputRef.current?.focus()
  }

  const handleLauncherMindmapPill = () => {
    if (composerBlocked) return
    const trimmed = input.trim()
    const basePrompt =
      trimmed !== ''
        ? `请围绕以下主题发散一张思维导图：${trimmed}`
        : '请围绕「智能协作画布核心功能」发散一张思维导图'
    const composed = composePromptWithContext({
      text: basePrompt,
      skill: activeSkill,
      mentionedElements: effectiveReferencedElements,
    })
    dispatchPrompt(composed, images, effectiveReferencedElements)
  }

  const activeTurnId = useMemo(
    () => (busy ? (harnessActiveTurnId ?? deriveActiveTurnId(entries, records, busy)) : undefined),
    [entries, records, busy, harnessActiveTurnId],
  )
  const liveStatus = useMemo(
    () => deriveLiveExecutionStatus(records, { busy, activeTurnId }),
    [records, busy, activeTurnId],
  )
  const liveFailure = useMemo(
    () =>
      liveStatus === null
        ? null
        : findLatestLiveFailure(records, {
            turnId: liveStatus.turnId,
            episode: liveStatus.episode,
          }),
    [liveStatus, records],
  )

  const showQuickActions =
    !isEmptyCanvas &&
    !busy &&
    !locked &&
    pendingApproval === null &&
    effectiveReferencedElements.length > 0 &&
    selectedIds.length > 0

  const isMultiline = isEmptyCanvas || multilineExpanded || input.includes('\n')
  const canSend =
    !locked &&
    (input.trim() !== '' ||
      images.length > 0 ||
      activeSkill !== null ||
      (!isEmptyCanvas && effectiveReferencedElements.length > 0))

  return (
    <div
      className={`canvas-command-bar${isEmptyCanvas ? ' is-launcher' : ' is-docked'}`}
      data-testid={isEmptyCanvas ? 'command-bar-launcher' : 'command-bar-docked'}
      data-context-drop="command-bar"
      aria-label={isEmptyCanvas ? '画布破冰指令卡' : '统一画布指令栏'}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {liveStatus !== null && (
        <LiveExecutionStatusRow
          status={liveStatus}
          latestFailure={liveFailure}
          testId={liveStatusMirroredInDrawer ? 'command-bar-live-status' : 'exec-live-status'}
          className="command-bar-live-status"
          announceFailure={!liveStatusMirroredInDrawer}
        />
      )}

      {pendingApproval !== null && (
        <div
          className={`dryrun-approval-card command-bar-approval${pendingApproval.reason === 'destructive-delete' ? ' is-destructive' : ''}`}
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

      {isEmptyCanvas && (
        <div className="command-bar-launcher-head">
          <span className="command-bar-launcher-kicker">
            <SparklesIcon size={13} />
            空间优先画布
          </span>
          <h2>把一段文字直接变成结构图，或从示例开始</h2>
        </div>
      )}

      {showQuickActions && (
        <div
          className="command-bar-quick-actions"
          data-testid="command-bar-quick-actions"
          role="group"
          aria-label="选中元素快捷微调"
        >
          {INLINE_QUICK_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              className="command-bar-quick-chip"
              data-testid={`quick-action-${action.id}`}
              title={quickActionHint ?? action.prompt}
              onClick={() => handleQuickAction(action)}
            >
              <SparklesIcon size={12} />
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      )}

      <form
        className="command-bar-form"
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
        <div className="composer-shell command-bar-shell">
          <ContextChipsRail
            activeSkill={activeSkill}
            onRemoveSkill={() => setActiveSkill(null)}
            selectionElements={autoSelectionElements}
            onDismissSelection={handleDismissSelectionChip}
            mentionedElements={manualMentionedElements}
            onRemoveMention={(id) =>
              setManualMentionIds((current) => current.filter((itemId) => itemId !== id))
            }
            onHoverElement={handleHoverElement}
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
          {launcherHint !== null && isEmptyCanvas && (
            <div className="command-bar-launcher-hint" role="status">
              {launcherHint}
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
            className={`composer-input command-bar-input${isMultiline ? ' is-multiline' : ''}`}
            rows={isEmptyCanvas ? 3 : isMultiline ? 3 : 1}
            value={input}
            onChange={(event) => {
              setDismissedTriggerKey(null)
              if (launcherHint !== null) setLauncherHint(null)
              if (event.target.value.trim() === '') {
                pastedInLauncherRef.current = false
              }
              setInput(event.target.value)
            }}
            onPaste={(event) => {
              if (busy || locked) return
              const files = imageFilesFromTransfer(event.clipboardData)
              if (files.length === 0) {
                if (isEmptyCanvas) {
                  pastedInLauncherRef.current = true
                }
                return
              }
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
                    (isEmptyCanvas ? LAUNCHER_PLACEHOLDER : DOCKED_PLACEHOLDER))
            }
            disabled={locked || pendingApproval !== null}
          />

          <div className="composer-actions command-bar-actions">
            <AddContextControl
              ref={contextControlRef}
              mode={effectivePopupMode}
              onModeChange={handlePopupModeChange}
              disabled={composerBlocked}
              canUploadImages={images.length < MAX_IMAGES}
              onPickImages={() => fileInputRef.current?.click()}
              canvasElements={canvasElements}
              mentionedIds={manualMentionIdSet}
              onToggleMention={handleToggleMention}
              onHoverElement={handleHoverElement}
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
            {!isEmptyCanvas && (
              <button
                type="button"
                className={`composer-btn command-bar-expand-btn${multilineExpanded ? ' active' : ''}`}
                data-testid="command-bar-expand-btn"
                aria-label={multilineExpanded ? '收起为单行输入' : '展开为多行输入'}
                aria-pressed={multilineExpanded}
                title={multilineExpanded ? '收起为单行输入' : '展开为多行输入'}
                onClick={() => setMultilineExpanded((prev) => !prev)}
              >
                {multilineExpanded ? '收起' : '多行'}
              </button>
            )}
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
              <button type="submit" className="send-btn" aria-label="发送" disabled={!canSend}>
                <SendIcon size={15} />
              </button>
            )}
          </div>
        </div>

        {(onThinkingEffortChange !== undefined ||
          onCustomModelChange !== undefined ||
          onPreviewModeChange !== undefined) && (
          <div className="composer-controls-bar command-bar-controls">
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

        <div className="composer-hint command-bar-footer">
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

      {isEmptyCanvas && (
        <div className="command-bar-launcher-extras">
          <div className="command-bar-launcher-pills" role="group" aria-label="快捷破冰入口">
            <button
              type="button"
              className="command-bar-launcher-pill"
              data-testid="launcher-pill-paste-to-diagram"
              disabled={composerBlocked}
              onClick={handleLauncherPastePill}
            >
              粘贴文本转流程/架构图
            </button>
            <button
              type="button"
              className="command-bar-launcher-pill"
              data-testid="launcher-pill-mindmap"
              disabled={composerBlocked}
              onClick={handleLauncherMindmapPill}
            >
              一句话发散思维导图
            </button>
            <button
              type="button"
              className="command-bar-launcher-pill is-highlight"
              data-testid="launcher-pill-flawed-order"
              disabled={composerBlocked}
              onClick={onOpenFlawedOrderSample}
            >
              打开示例：含逻辑漏洞的订单状态流
            </button>
          </div>
          {templates.length > 0 && (
            <div className="command-bar-template-row" data-testid="command-bar-template-row">
              <span className="command-bar-template-label">或从模板开始：</span>
              {templates.map((template, index) => (
                <span key={template.id} className="command-bar-template-item">
                  {index > 0 && (
                    <span className="command-bar-template-sep" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <button
                    type="button"
                    className="command-bar-template-link"
                    data-testid={`template-${template.id}`}
                    disabled={composerBlocked}
                    onClick={() => onUseTemplate(template.id)}
                  >
                    {template.title}
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
