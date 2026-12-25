import { mindmapRecoveryDraft } from './mindmapRecovery'
import { normalizeUserInput } from '../userInput'
import { editScope } from '../quality/edit-scope'
import { useTextAttachment } from './TextAttachment'
import { useComposerInput, useComposerDraft } from './useComposerDraft'
import { WorkbenchControls, type WorkbenchModelProps } from './ComposerControls'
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
import type { CanvasWriteMode, ThinkingEffort } from '../runtime/providers/types'
import {
  composePromptWithContext,
  findCanvasSkill,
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
import {
  AlertIcon,
  ChevronIcon,
  ExpandLinesIcon,
  PanelRightIcon,
  PaperclipIcon,
  SendIcon,
  SparklesIcon,
  StopIcon,
} from './icons'
import { parseProviderFailureMessage } from '../runtime/providerErrors'
import { MAX_IMAGES, MAX_TOTAL_IMAGE_CHARS, imageFilesFromTransfer, readImageFile } from './images'
import { LAUNCHER_PASTE_PROMPT_PREFIX } from './commandBarPrompt'
import { LiveExecutionStatusRow } from './ExecutionLog'
import {
  deriveActiveTurnId,
  deriveLiveExecutionStatus,
  findLatestLiveFailure,
  formatLiveExecutionStatus,
  latestTurnError,
} from './sessionView'
import type { UseAgentHarnessResult } from './useAgentHarness'

const LAUNCHER_PLACEHOLDER = '描述想画的流程图、架构图或思维导图，也可直接粘贴文档内容…'
const DOCKED_PLACEHOLDER = '输入修改要求或继续添加内容，输入 @ 引用元素，/ 选择技能…'

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
}

function TokenRing({
  used,
  limit,
  compactionCount = 0,
  compact = true,
}: {
  readonly used: number
  readonly limit: number
  readonly compactionCount?: number
  readonly compact?: boolean
}) {
  const ratio = limit > 0 ? Math.min(1, Math.max(0, used / limit)) : 0
  const radius = 5.5
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - ratio)
  const tone = ratio > 0.85 ? '#ef4444' : ratio > 0.6 ? '#f59e0b' : 'currentColor'
  const detailTitle = `上下文已用 ${formatTokenCount(used)} / ${formatTokenCount(limit)} (${Math.round(ratio * 100)}%)${
    compactionCount > 0 ? ` · 已压缩 ${compactionCount} 次` : ''
  }`
  return (
    <span className={`token-ring-wrap${compact ? ' is-compact' : ''}`} title={detailTitle}>
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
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
      {!compact && (
        <span>
          {formatTokenCount(used)} / {formatTokenCount(limit)}
        </span>
      )}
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
  /** 以指定画布技能与精确问题元素集合提交指令（issue #196） */
  submitWithSkillAndMentions(
    skillId: string | null,
    elementIds: readonly string[],
    text?: string,
  ): void
}

/** 指令栏当前有效引用 Chip 集合变化快照，供画布计算同源上下文光圈（issue #198） */
export interface ActiveContextRefsSnapshot {
  readonly hasChips: boolean
  readonly mentionedIds: readonly string[]
}

export interface CanvasCommandBarProps {
  readonly ref?: Ref<CanvasCommandBarHandle>
  /** 破冰卡实际发送时提供原始文本，纯图片或无输入的胶囊传空串。 */
  readonly onFirstPrompt?: (text: string) => void
  /** 是否处于破冰态：true 显示居中破冰卡，false 显示底部常驻指令栏 */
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
  /** 从 `+` 菜单打开 Mermaid 双向转换工作台 */
  readonly onOpenMermaidStudio?: () => void
  /** 破冰卡底部模板列表与点击回调 */
  readonly templates: readonly CommandBarTemplateItem[]
  readonly onUseTemplate: (templateId: string) => void
  /** 打开模板画廊；不传则不显示「更多模板…」 */
  readonly onOpenTemplateGallery?: () => void
  /** 破冰卡「打开示例：含逻辑漏洞的订单状态流」回调 */
  readonly onOpenFlawedOrderSample: () => void
  readonly thinkingEffort?: ThinkingEffort
  readonly onThinkingEffortChange?: (effort: ThinkingEffort) => void
  readonly writeMode?: CanvasWriteMode
  readonly onWriteModeChange?: (mode: CanvasWriteMode) => void
  readonly modelControls?: WorkbenchModelProps
  readonly customModel?: string
  readonly onCustomModelChange?: (model: string) => void
  /** 离线演示模式下选区快捷动作的补充说明（仅用于悬停 title，不额外占高） */
  readonly quickActionHint?: string
  /**
   * 抽屉内的 AI 对话面板当前是否已挂载显示（issue #197）。
   * 抽屉关闭时由指令栏上方承载唯一 `data-testid="exec-live-status"`；
   * 抽屉展开时指令栏上方仍镜像显示同一进度，但改用 `command-bar-live-status` 避免 DOM 重复。
   */
  readonly liveStatusMirroredInDrawer?: boolean
  readonly collapsed?: boolean
  readonly onCollapsedChange?: (collapsed: boolean) => void
  /** 在右侧协作栏打开完整对话视图并无缝保留当前草稿 */
  readonly onOpenSidebar?: () => void
}

export function CanvasCommandBar({
  ref,
  isEmptyCanvas,
  onFirstPrompt,
  harness,
  selectedIds,
  canvasElements,
  onMentionedIdsChange,
  onActiveContextRefsChange,
  onHoverHighlight,
  onImportCanvasFile,
  onOpenMermaidStudio,
  templates,
  onUseTemplate,
  onOpenTemplateGallery,
  onOpenFlawedOrderSample,
  thinkingEffort = 'none',
  onThinkingEffortChange,
  writeMode = 'edit',
  onWriteModeChange,
  modelControls,
  quickActionHint,
  liveStatusMirroredInDrawer = false,
  collapsed: collapsedProp,
  onCollapsedChange,
  onOpenSidebar,
}: CanvasCommandBarProps) {
  const {
    entries,
    records,
    busy,
    activeTurnId: harnessActiveTurnId,
    send,
    steer,
    pendingSteers,
    retry,
    canRetry,
    stop,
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
    mentionedElementIds: manualMentionIds,
    setMentionedElementIds: setManualMentionIds,
    textAttachment,
    prepareSubmission,
  } = useComposerDraft()
  const [imageError, setImageError] = useState<string | null>(null)
  const [launcherHint, setLauncherHint] = useState<string | null>(null)
  const [dismissedErrorId, setDismissedErrorId] = useState<string | null>(null)
  const [internalCollapsed, setInternalCollapsed] = useState(false)
  const effectiveCollapsed = collapsedProp ?? internalCollapsed
  const setCollapsed = useCallback(
    (next: boolean) => {
      if (collapsedProp === undefined) setInternalCollapsed(next)
      onCollapsedChange?.(next)
    },
    [collapsedProp, onCollapsedChange],
  )
  const [multilineExpanded, setMultilineExpanded] = useState(false)
  const [popupMode, setPopupMode] = useState<ComposerPopupMode>('closed')
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const [dismissedSelection, setDismissedSelection] = useState<{
    readonly key: string
    readonly ids: readonly string[]
  }>({ key: '', ids: [] })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachment = useTextAttachment(textAttachment)
  const importInputRef = useRef<HTMLInputElement>(null)
  const isCollapsed = !isEmptyCanvas && effectiveCollapsed
  const isMultiline = isEmptyCanvas || multilineExpanded
  const { composerInputRef, caret, setSelection, restoreRef } = useComposerInput(
    input,
    isCollapsed,
    isMultiline,
  )
  const contextControlRef = useRef<AddContextControlHandle>(null)
  const pastedInLauncherRef = useRef(false)
  const submitTokenRef = useRef(0)

  // 退出空画布破冰卡形态时立即清理粘贴标记，避免形态切换后残留误加转图前缀
  useEffect(() => {
    if (!isEmptyCanvas) {
      pastedInLauncherRef.current = false
    }
  }, [isEmptyCanvas])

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

  // 画布任意位置粘贴图片时交给统一指令栏；运行中或只读时不拦截
  useEffect(() => {
    if (busy || locked) return
    const onPaste = (event: ClipboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.canvas-command-bar, .agent-composer, .composer-shell') !== null
      ) {
        return
      }
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      setCollapsed(false)
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages, busy, locked, setCollapsed])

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

  // 指令栏展示的全部引用元素（选区与手动 @ 去重保序）。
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

  const composerBlocked =
    busy || harness.preparing || locked || pendingApproval !== null || attachment.reading
  const inlineTrigger = composerBlocked ? null : detectInlineTrigger(input, true, caret)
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
      setManualMentionIds,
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
      explicitMentionIds: readonly string[],
    ) => {
      if (composerBlocked) return
      const outgoing = prepareSubmission(promptText)
      if (outgoing === null) return
      const token = (submitTokenRef.current += 1)
      onMentionedIdsChange?.(explicitMentionIds)
      void send(outgoing.text, attachedImages, () => {
        outgoing.consume()
        if (isEmptyCanvas) onFirstPrompt?.(input.trim())
        pastedInLauncherRef.current = false
        setDismissedTriggerKey(null)
        setPopupMode('closed')
        setImageError(null)
        setLauncherHint(null)
        setMultilineExpanded(false)
      }).finally(() => {
        if (submitTokenRef.current === token) {
          onMentionedIdsChange?.([])
        }
      })
    },
    [
      composerBlocked,
      prepareSubmission,
      isEmptyCanvas,
      input,
      onFirstPrompt,
      onMentionedIdsChange,
      send,
    ],
  )

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        setCollapsed(false)
        composerInputRef.current?.focus()
        window.requestAnimationFrame(() => composerInputRef.current?.focus())
      },
      addMentionIds: (ids: readonly string[]) => {
        if (ids.length === 0) return
        setCollapsed(false)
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
      submitWithSkillAndMentions: (
        skillId: string | null,
        elementIds: readonly string[],
        text = '',
      ) => {
        if (composerBlocked) return
        const skill = skillId === null ? null : (findCanvasSkill(skillId) ?? null)
        const refs: MentionedElementRef[] = []
        const seen = new Set<string>()
        for (const id of elementIds) {
          if (seen.has(id)) continue
          const found = elementById.get(id)
          if (found !== undefined) {
            seen.add(id)
            refs.push(found)
          }
        }
        const composed = composePromptWithContext({
          text,
          skill,
          mentionedElements: refs,
        })
        if (composed === '') return
        dispatchPrompt(
          composed,
          [],
          refs.map((item) => item.id),
        )
      },
    }),
    [
      composerInputRef,
      composerBlocked,
      dispatchPrompt,
      elementById,
      setCollapsed,
      setManualMentionIds,
    ],
  )

  const handleSubmit = () => {
    if (pendingApproval !== null || locked || harness.preparing || attachment.reading) return
    if (busy) {
      if (input.trim() === '') return
      if (steer(input)) {
        setInput('')
        setPopupMode('closed')
      }
      return
    }
    const text = normalizeUserInput(input)
    // 仅当用户在破冰卡内粘贴文本或输入多行结构化文本时自动拼接转图前缀；
    // 短单行普通指令原样发送，且统一经 composePromptWithContext 保留技能前缀与元素提及头（issue #192 / #165）
    const shouldPrependLauncherPaste =
      isEmptyCanvas && text !== '' && (pastedInLauncherRef.current || input.includes('\n'))
    const effectiveText = shouldPrependLauncherPaste
      ? `${LAUNCHER_PASTE_PROMPT_PREFIX}${text}`
      : input
    // 局部编辑优先手动标签，没有标签时使用选区。其余选中元素仍随画布上下文送出。
    const scope = editScope(effectiveText)
    let references = effectiveReferencedElements
    if (scope === 'mentions' && manualMentionedElements.length) references = manualMentionedElements
    if (scope === 'selection') {
      // 同时手动提及过的选中元素在自动选区标签里已去重，仍属于选区。
      const selection = references.filter((element) => selectedIds.includes(element.id))
      if (selection.length) references = selection
    }
    const composed = composePromptWithContext({
      text: effectiveText,
      skill: activeSkill,
      mentionedElements: references,
    })
    if (composed === '' && images.length === 0 && !attachment.file) return
    // 仅显式 @ 提及的元素写入 mentionedIds 以约束 MentionScope；选区继续通过 <canvas_context>.selected 提供上下文，不限制全局修改。
    // 当同时存在手动 @ 提及且指令明确同时修改选区与手动提及时（scope === 'references'），并入当前选区以免选区被 MentionScope 拦截。
    const explicitMentionIds =
      scope === 'selection'
        ? manualMentionedElements
            .filter((element) => selectedIds.includes(element.id))
            .map((item) => item.id)
        : scope === 'references' && manualMentionedElements.length > 0
          ? references.map((item) => item.id)
          : manualMentionedElements.map((item) => item.id)
    dispatchPrompt(composed, images, explicitMentionIds)
  }

  const handleQuickAction = (action: InlineQuickAction) => {
    if (composerBlocked) return
    const composed = composePromptWithContext({
      text: action.prompt,
      mentionedElements: effectiveReferencedElements,
    })
    dispatchPrompt(
      composed,
      [],
      manualMentionedElements.map((item) => item.id),
    )
  }

  const handleLauncherPastePill = () => {
    if (composerBlocked) return
    const text = normalizeUserInput(input)
    if (text !== '' || attachment.file) {
      const composed = composePromptWithContext({
        text: `${LAUNCHER_PASTE_PROMPT_PREFIX}${text}`,
        skill: activeSkill,
        mentionedElements: effectiveReferencedElements,
      })
      dispatchPrompt(
        composed,
        images,
        manualMentionedElements.map((item) => item.id),
      )
      return
    }
    setLauncherHint('请在上方粘贴需求说明、技术文档或会议纪要，按 Enter 立即生成图表')
    composerInputRef.current?.focus()
  }

  const handleLauncherMindmapPill = () => {
    if (composerBlocked) return
    const text = normalizeUserInput(input)
    const basePrompt =
      text !== ''
        ? `请围绕以下主题发散一张思维导图：${text}`
        : attachment.file
          ? '请根据附件内容生成一张思维导图'
          : '请围绕「智能协作画布核心功能」发散一张思维导图'
    const composed = composePromptWithContext({
      text: basePrompt,
      skill: activeSkill,
      mentionedElements: effectiveReferencedElements,
    })
    dispatchPrompt(
      composed,
      images,
      manualMentionedElements.map((item) => item.id),
    )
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

  const latestError = useMemo(() => {
    if (busy || liveStatusMirroredInDrawer || entries.length === 0) return null
    return latestTurnError(entries)
  }, [busy, entries, liveStatusMirroredInDrawer])

  const activeError =
    latestError !== null && dismissedErrorId !== latestError.id ? latestError : null
  const recoveryDraft = mindmapRecoveryDraft(activeError ?? undefined, records)
  const activeErrorFailure = useMemo(
    () => (activeError === null ? null : parseProviderFailureMessage(activeError.message)),
    [activeError],
  )

  const showQuickActions =
    !isEmptyCanvas &&
    !busy &&
    !locked &&
    pendingApproval === null &&
    effectiveReferencedElements.length > 0 &&
    selectedIds.length > 0

  const canSend =
    !harness.preparing &&
    !attachment.reading &&
    !locked &&
    (attachment.file !== null ||
      input.trim() !== '' ||
      images.length > 0 ||
      activeSkill !== null ||
      (!isEmptyCanvas && effectiveReferencedElements.length > 0))

  if (isCollapsed) {
    const selectedBadge =
      (autoSelectionElements.length ? ` · 画布已选 ${autoSelectionElements.length} 项` : '') +
      (manualMentionedElements.length ? ` · @ 提及 ${manualMentionedElements.length} 项` : '')
    const hasCollapsedError = !busy && activeError !== null
    const searchStatus =
      busy && liveStatus?.query ? formatLiveExecutionStatus(liveStatus) : undefined
    return (
      <div
        className="canvas-command-bar is-collapsed"
        data-testid="command-bar-collapsed"
        data-context-drop="command-bar"
        aria-label="已折叠的画布 AI 指令栏"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={`command-bar-collapsed-pill${hasCollapsedError ? ' has-error' : ''}`}
          data-testid="command-bar-expand-pill"
          aria-label="展开底部 AI 指令栏"
          aria-description={searchStatus}
          title={
            hasCollapsedError
              ? (activeErrorFailure?.headline ?? activeError.message)
              : (searchStatus ?? '展开底部 AI 指令栏')
          }
          onClick={() => {
            setCollapsed(false)
            window.requestAnimationFrame(() => composerInputRef.current?.focus())
          }}
        >
          {hasCollapsedError ? <AlertIcon size={14} /> : <SparklesIcon size={14} />}
          <span>
            {busy
              ? (searchStatus ?? 'AI 运行中…')
              : hasCollapsedError
                ? 'AI 指令 · 执行失败'
                : 'AI 指令'}
            {selectedBadge}
          </span>
          <ChevronIcon size={13} className="command-bar-chevron is-up" />
        </button>
      </div>
    )
  }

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

      {activeError !== null && (
        <div
          className="command-bar-error-banner"
          data-testid="command-bar-error-banner"
          role="alert"
        >
          <span className="command-bar-error-icon" aria-hidden="true">
            <AlertIcon size={14} />
          </span>
          <span
            className="command-bar-error-text"
            title={activeErrorFailure?.detailLine ?? activeError.message}
          >
            {activeErrorFailure?.headline ?? activeError.message}
            {activeErrorFailure?.suggestion !== undefined && activeErrorFailure.suggestion !== ''
              ? ` · ${activeErrorFailure.suggestion}`
              : ''}
            {activeError.appliedTransactions !== undefined &&
            !activeError.message.includes('本轮已应用')
              ? `（本轮已应用 ${activeError.appliedTransactions} 个事务）`
              : ''}
          </span>
          <div className="command-bar-error-actions">
            {activeError.retryable && canRetry && !(recoveryDraft && input) && (
              <button
                type="button"
                className="command-bar-error-btn is-primary"
                data-testid="command-bar-error-retry"
                onClick={() => {
                  if (recoveryDraft) {
                    setDismissedErrorId(activeError.id)
                    setInput(recoveryDraft)
                    composerInputRef.current?.focus()
                  } else {
                    void retry()
                  }
                }}
              >
                {recoveryDraft ? '起草精简请求' : '重试'}
              </button>
            )}
            {onOpenSidebar !== undefined && (
              <button
                type="button"
                className="command-bar-error-btn"
                data-testid="command-bar-error-details"
                onClick={onOpenSidebar}
              >
                查看详情
              </button>
            )}
            <button
              type="button"
              className="command-bar-error-dismiss"
              data-testid="command-bar-error-dismiss"
              aria-label="关闭错误提示"
              title="关闭错误提示"
              onClick={() => setDismissedErrorId(activeError.id)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {isEmptyCanvas && (
        <div className="command-bar-launcher-head">
          <h2>输入想法或粘贴文档，快速生成可编辑图表</h2>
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
              disabled={composerBlocked}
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
        <div className="composer-shell command-bar-shell">
          {attachment.view}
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
            rows={isMultiline ? 3 : 1}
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
                ? '请在画布待删红框旁确认或取消批量删除…'
                : busy
                  ? '生成中，可补充要求…'
                  : (activeSkill?.placeholder ??
                    (isEmptyCanvas ? LAUNCHER_PLACEHOLDER : DOCKED_PLACEHOLDER))
            }
            disabled={locked || pendingApproval !== null}
          />

          <div className="composer-actions command-bar-actions">
            <AddContextControl
              onAttachText={attachment.open}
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
              <PaperclipIcon size={14} />
            </button>
            {(modelControls !== undefined ||
              onThinkingEffortChange !== undefined ||
              onWriteModeChange !== undefined) && (
              <>
                <span className="command-bar-divider" aria-hidden="true" />
                <WorkbenchControls
                  model={modelControls}
                  effort={thinkingEffort}
                  onEffort={onThinkingEffortChange}
                  writeMode={writeMode}
                  onWriteMode={onWriteModeChange}
                  disabled={busy}
                />
              </>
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
              accept=".json,.repro.json,.mmd,.mermaid,application/json"
              data-testid="agent-import-input"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) onImportCanvasFile?.(file)
              }}
            />
            <span className="composer-spacer" />
            {diagnostics.request !== undefined && (
              <TokenRing
                used={diagnostics.request.estimatedTokens}
                limit={diagnostics.request.contextWindow}
                compactionCount={diagnostics.compactionCount}
                compact
              />
            )}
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
                <ExpandLinesIcon size={13} />
              </button>
            )}
            {onOpenSidebar !== undefined && (
              <button
                type="button"
                className="composer-btn command-bar-open-sidebar-btn"
                data-testid="command-bar-open-sidebar-btn"
                aria-label="在侧边打开"
                title="在右侧栏打开完整对话与思考过程"
                onClick={onOpenSidebar}
              >
                <PanelRightIcon size={13} />
                <span>侧边</span>
              </button>
            )}
            {!isEmptyCanvas && (
              <button
                type="button"
                className="composer-btn command-bar-collapse-btn"
                data-testid="command-bar-collapse-btn"
                aria-label="收起底部 AI 指令栏"
                title="收起底部 AI 指令栏"
                onClick={() => setCollapsed(true)}
              >
                <ChevronIcon size={13} className="command-bar-chevron is-down" />
              </button>
            )}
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

        {(locked || notice !== null) && (
          <div className="composer-hint command-bar-footer">
            {locked ? (
              <span className="composer-notice">另一个标签页正在使用当前画布，当前页为只读</span>
            ) : (
              <span className="composer-notice" role="status">
                {notice}
              </span>
            )}
          </div>
        )}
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
              试用示例：电商订单流转图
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
              {onOpenTemplateGallery !== undefined && (
                <span className="command-bar-template-item">
                  <span className="command-bar-template-sep" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    className="command-bar-template-link"
                    data-testid="template-gallery-open"
                    disabled={composerBlocked}
                    onClick={onOpenTemplateGallery}
                  >
                    更多模板…
                  </button>
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
