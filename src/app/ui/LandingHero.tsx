/**
 * 首页命令行:参考 Codex 的居中 prompt 结构 + 即梦的暗色渐变光效。
 * 提交后由 App 切到画布工作区,并把 prompt 交给 AgentPanel 自动执行。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronIcon } from '../../agent/panel/icons'
import { ModeSelect, type ModeOption } from '../../agent/panel'
import type { AgentImage } from '../../shared/agent-runtime'
import {
  MAX_IMAGES,
  MAX_TOTAL_IMAGE_CHARS,
  imageFilesFromTransfer,
  readImageFile,
} from '../../agent/panel/images'
import { PlusIcon, SendIcon, SparklesIcon } from './icons'

const SUGGESTIONS = ['生成示例流程图', '画一个三层架构图', '把画布整理成三层']

export interface LandingHeroProps {
  readonly onSubmit: (prompt: string, images?: readonly AgentImage[]) => void
  readonly onStartBlank: () => void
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
  modeLabel = 'Mock',
  modeOptions,
  activeMode,
  onModeChange,
}: LandingHeroProps) {
  const [value, setValue] = useState('')
  const [skillsOpen, setSkillsOpen] = useState(false)
  const [images, setImages] = useState<readonly AgentImage[]>([])
  const [imageError, setImageError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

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

  const submit = (text: string): void => {
    const prompt = text.trim()
    if (prompt === '' && images.length === 0) return
    const attached = images
    setImages([])
    setImageError(null)
    onSubmit(prompt, attached)
  }

  const insertMention = (): void => {
    setValue((current) => `${current}@`)
    inputRef.current?.focus()
  }

  return (
    <main className="landing">
      <div className="landing-aurora aurora-a" aria-hidden="true" />
      <div className="landing-aurora aurora-b" aria-hidden="true" />
      <div className="landing-aurora aurora-c" aria-hidden="true" />
      <div className="landing-grid" aria-hidden="true" />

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

        <form
          className="landing-prompt"
          onSubmit={(event) => {
            event.preventDefault()
            submit(value)
          }}
        >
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
            <button
              type="button"
              className="landing-attach"
              onClick={onStartBlank}
              aria-label="新建空白画布"
              title="新建空白画布"
            >
              <PlusIcon size={17} />
              <span>空白</span>
            </button>

            <div className="landing-prompt-editor">
              <div className="landing-prompt-main">
                <textarea
                  ref={inputRef}
                  aria-label="指令输入"
                  data-agent-input
                  className="landing-input"
                  value={value}
                  rows={2}
                  onChange={(event) => setValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      submit(value)
                    }
                  }}
                  placeholder="描述你想创建的画布，例如：画一个三层架构图…"
                  autoComplete="off"
                />
              </div>

              <div className="landing-prompt-bottom">
                <div className="landing-tools">
                  <span className="landing-tool active">
                    <SparklesIcon size={13} />
                    AI Agent
                  </span>
                  <button
                    type="button"
                    className="landing-tool"
                    aria-expanded={skillsOpen}
                    onClick={() => setSkillsOpen((open) => !open)}
                  >
                    <SparklesIcon size={13} />
                    Skills
                  </button>
                  <button
                    type="button"
                    className="landing-tool"
                    onClick={() => fileRef.current?.click()}
                  >
                    图片
                  </button>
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
                  <button type="button" className="landing-tool" onClick={insertMention}>
                    @ 提及
                  </button>
                </div>
                <div className="landing-submit">
                  <ModeSelect
                    className="landing-model"
                    options={modeOptions ?? []}
                    value={activeMode ?? modeOptions?.[0]?.value ?? 'mock'}
                    onChange={(next) => onModeChange?.(next)}
                    fallbackLabel={modeLabel}
                  />
                  <button
                    type="submit"
                    className="landing-send"
                    aria-label="发送"
                    disabled={value.trim() === '' && images.length === 0}
                  >
                    <SendIcon size={16} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {skillsOpen && (
            <div className="landing-skills-menu" role="menu" aria-label="技能快捷入口">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="landing-skill"
                  role="menuitem"
                  onClick={() => {
                    setSkillsOpen(false)
                    submit(suggestion)
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </form>

        <div className="landing-suggestions">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="landing-chip"
              onClick={() => submit(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <div className="landing-foot">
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
