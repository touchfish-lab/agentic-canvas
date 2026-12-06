/**
 * 首页命令行:参考 Codex / Antigravity 的居中 prompt 结构与统一 `+` 上下文入口。
 * 主题与画布工作台共用同一套 Theme Token，消除进入工作台时的明暗闪烁。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronIcon } from '../../agent/panel/icons'
import { ModeSelect, type ModeOption } from '../../agent/panel'
import {
  AddContextControl,
  ContextChipsRail,
  type AddContextControlHandle,
  type ComposerPopupMode,
} from '../../agent/panel/ContextComposerBar'
import {
  detectInlineTrigger,
  inlineTriggerKey,
  stripInlineTrigger,
} from '../../agent/panel/contextTrigger'
import { composePromptWithContext, type CanvasSkill } from '../../agent/skills/catalog'
import type { AgentImage } from '../../shared/agent-runtime'
import {
  MAX_IMAGES,
  MAX_TOTAL_IMAGE_CHARS,
  imageFilesFromTransfer,
  readImageFile,
} from '../../agent/panel/images'
import { describeMockLimitation, type MockLimitationEntry } from '../modeLabel'
import { SendIcon, SparklesIcon } from './icons'

const SUGGESTIONS = ['生成示例流程图', '画一条产品发布时间线', '制作技术方案对比表']

export interface LandingHeroProps {
  readonly onSubmit: (prompt: string, images?: readonly AgentImage[]) => void
  readonly onStartBlank: () => void
  readonly onImportCanvasFile?: (file: File) => void
  readonly onOpenSettings?: () => void
  readonly onOpenShowcase?: () => void
  readonly activePresetLabel?: string
  /** 当前模式的短标签;只在没有可切换项时作为纯文本展示 */
  readonly modeLabel?: string
  /** 可切换的运行模式;缺省或只有一项时不渲染选择器 */
  readonly modeOptions?: readonly ModeOption[]
  readonly activeMode?: string
  readonly onModeChange?: (value: string) => void
}

export function LandingHero({
  onSubmit,
  onStartBlank,
  onImportCanvasFile,
  onOpenSettings,
  onOpenShowcase,
  activePresetLabel,
  modeLabel = 'Mock',
  modeOptions,
  activeMode,
  onModeChange,
}: LandingHeroProps) {
  const [value, setValue] = useState('')
  const [popupMode, setPopupMode] = useState<ComposerPopupMode>('closed')
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const [activeSkill, setActiveSkill] = useState<CanvasSkill | null>(null)
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [imageError, setImageError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const contextControlRef = useRef<AddContextControlHandle>(null)

  const inlineTrigger = detectInlineTrigger(value, false)
  const triggerKey = inlineTriggerKey(inlineTrigger)
  const inlineActive = inlineTrigger !== null && dismissedTriggerKey !== triggerKey
  const effectivePopupMode: ComposerPopupMode =
    popupMode !== 'closed' ? popupMode : inlineActive ? inlineTrigger.kind : 'closed'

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

  const addImages = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return
      setImageError(null)
      const remaining = MAX_IMAGES - images.length
      if (remaining <= 0) return
      try {
        const next = await Promise.all(files.slice(0, remaining).map(readImageFile))
        const currentChars = images.reduce((sum, image) => sum + image.data.length, 0)
        const nextChars = next.reduce((sum, image) => sum + image.data.length, 0)
        if (currentChars + nextChars > MAX_TOTAL_IMAGE_CHARS) {
          setImageError('图片总大小过大,请减少图片数量或压缩后再试')
          return
        }
        setImages((current) => [...current, ...next].slice(0, MAX_IMAGES))
      } catch (cause) {
        setImageError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [images],
  )

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = imageFilesFromTransfer(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [addImages])

  const submit = (rawText: string, overrideSkill: CanvasSkill | null = activeSkill): void => {
    const composed = composePromptWithContext({ text: rawText, skill: overrideSkill })
    if (composed === '' && images.length === 0) return
    const attached = images
    setImages([])
    setActiveSkill(null)
    setPopupMode('closed')
    setImageError(null)
    onSubmit(composed, attached)
  }

  const handleSelectSkill = (skill: CanvasSkill): void => {
    setActiveSkill(skill)
    if (inlineTrigger !== null) {
      setValue(stripInlineTrigger(value, inlineTrigger))
    }
    setPopupMode('closed')
    inputRef.current?.focus()
  }

  const hasRealProvider = (modeOptions?.length ?? 0) > 1
  const canSend = value.trim() !== '' || images.length > 0 || activeSkill !== null
  // 离线演示要在用户动手之前说明白：不连接大模型、支持范围，以及怎么切换到真实模型（issue #149）
  const isMockMode = activeMode !== undefined ? activeMode === 'mock' : modeLabel.trim() === 'Mock'
  const mockEntry: MockLimitationEntry = hasRealProvider
    ? 'switch'
    : onOpenSettings !== undefined
      ? 'setup'
      : 'none'

  return (
    <main className="landing">
      <div className="landing-aurora aurora-a" aria-hidden="true" />
      <div className="landing-aurora aurora-b" aria-hidden="true" />
      <div className="landing-aurora aurora-c" aria-hidden="true" />
      <div className="landing-grid" aria-hidden="true" />

      {(onOpenShowcase !== undefined || activePresetLabel !== undefined) && (
        <div className="landing-top-actions">
          {activePresetLabel !== undefined && (
            <span className="landing-preset-badge" title="当前工作台外观主题">
              {activePresetLabel}
            </span>
          )}
          {onOpenShowcase !== undefined && (
            <button
              type="button"
              className="landing-showcase-btn"
              data-testid="open-showcase-btn"
              onClick={onOpenShowcase}
            >
              <SparklesIcon size={13} />
              <span>炫彩展示页</span>
            </button>
          )}
        </div>
      )}

      <div className="landing-content">
        <div className="landing-kicker">
          <span className="landing-kicker-dot" />
          AGENTIC CANVAS · 智能协作
        </div>
        <h1>
          把想法，
          <span className="gradient-text">画成一张图</span>
        </h1>
        <p className="landing-subtitle">
          用一句话描述，Agent 会通过工具在画布上创建、连接和整理元素。
          <br />
          每一步改动都可追踪，随时可以撤回。
        </p>
        {isMockMode && (
          <p className="landing-mock-note" data-testid="landing-mock-note">
            {describeMockLimitation(mockEntry)}
          </p>
        )}

        <form
          className="landing-prompt"
          onSubmit={(event) => {
            event.preventDefault()
            submit(value)
          }}
        >
          <ContextChipsRail
            activeSkill={activeSkill}
            onRemoveSkill={() => setActiveSkill(null)}
            mentionedElements={[]}
            onRemoveMention={() => {}}
          />

          {images.length > 0 && (
            <div className="landing-image-rail" aria-label="待发送图片">
              {images.map((image, index) => (
                <div className="landing-image-item" key={`${image.name ?? 'image'}-${index}`}>
                  <img
                    src={`data:${image.mediaType};base64,${image.data}`}
                    alt={image.name ?? `附图 ${index + 1}`}
                    className="landing-image"
                  />
                  <button
                    type="button"
                    className="landing-image-remove"
                    aria-label={`移除图片 ${index + 1}`}
                    onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          {imageError !== null && <div className="landing-image-error">{imageError}</div>}
          <div className="landing-prompt-body">
            <div className="landing-prompt-editor">
              <div className="landing-prompt-main">
                <textarea
                  ref={inputRef}
                  aria-label="指令输入"
                  data-agent-input
                  className="landing-input"
                  value={value}
                  rows={2}
                  onChange={(event) => {
                    setDismissedTriggerKey(null)
                    setValue(event.target.value)
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    if (contextControlRef.current?.handleEditorKeyDown(event) === true) {
                      return
                    }
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      submit(value)
                    }
                  }}
                  placeholder={
                    activeSkill?.placeholder ??
                    '描述你想创建的画布，或键入 / 选用画布技能（支持粘贴参考图）…'
                  }
                  autoComplete="off"
                />
              </div>

              <div className="landing-prompt-bottom">
                <div className="landing-tools">
                  <AddContextControl
                    ref={contextControlRef}
                    mode={effectivePopupMode}
                    onModeChange={handlePopupModeChange}
                    canUploadImages={images.length < MAX_IMAGES}
                    onPickImages={() => fileRef.current?.click()}
                    activeSkillId={activeSkill?.id ?? null}
                    onSelectSkill={handleSelectSkill}
                    {...(onImportCanvasFile !== undefined
                      ? { onImportCanvasFile: () => importRef.current?.click() }
                      : {})}
                    {...(inlineActive && inlineTrigger !== null && popupMode === 'closed'
                      ? { inlineQuery: inlineTrigger.query }
                      : {})}
                    placement="up"
                  />
                  <span className="landing-tool-hint">键入 / 选技能 · 支持粘贴参考图</span>

                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    data-testid="landing-image-input"
                    style={{ display: 'none' }}
                    onChange={(event) => {
                      const files = [...(event.target.files ?? [])]
                      event.target.value = ''
                      void addImages(files)
                    }}
                  />
                  <input
                    ref={importRef}
                    type="file"
                    accept=".json,.repro.json,application/json"
                    data-testid="landing-import-input"
                    style={{ display: 'none' }}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) onImportCanvasFile?.(file)
                    }}
                  />
                </div>
                <div className="landing-submit">
                  {hasRealProvider ? (
                    <ModeSelect
                      className="landing-model"
                      options={modeOptions ?? []}
                      value={activeMode ?? modeOptions?.[0]?.value ?? 'mock'}
                      onChange={(next) => onModeChange?.(next)}
                      fallbackLabel={modeLabel}
                    />
                  ) : onOpenSettings !== undefined ? (
                    <button
                      type="button"
                      className="landing-model-setup-btn"
                      data-testid="landing-open-settings"
                      onClick={onOpenSettings}
                      title="当前为离线 Mock 模式，点击查看模型配置"
                    >
                      <span className="landing-model">{modeLabel}</span>
                      <span className="landing-model-sep" aria-hidden="true">
                        ·
                      </span>
                      <span>配置模型</span>
                    </button>
                  ) : (
                    <ModeSelect
                      className="landing-model"
                      options={modeOptions ?? []}
                      value={activeMode ?? 'mock'}
                      onChange={(next) => onModeChange?.(next)}
                      fallbackLabel={modeLabel}
                    />
                  )}
                  <button
                    type="submit"
                    className="landing-send"
                    aria-label="发送"
                    disabled={!canSend}
                  >
                    <SendIcon size={16} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </form>

        <div className="landing-suggestions">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="landing-chip"
              onClick={() => submit(suggestion, null)}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <div className="landing-foot">
          {/* 「从空白画布开始」是空白画布的唯一入口：不再在输入框内放带「+」的磁贴，输入框里的「+」只表示「添加上下文」 */}
          <button type="button" className="landing-blank" onClick={onStartBlank}>
            从空白画布开始
            <ChevronIcon size={13} />
          </button>
          <span>支持 Mock / 真实模型 · 画布数据保存在本地</span>
        </div>
      </div>
    </main>
  )
}
