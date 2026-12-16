/**
 * 统一智能输入上下文控制条与弹出浮层（参考 Antigravity / Codex / DSH）：
 * - 单一 `+` 按钮唤起「添加上下文」菜单（上传参考图 / @ 提及画布元素 / / 画布技能 / 导入画布）；
 * - 工作台内键入 `@` 实时过滤画布节点、悬停高亮目标并插入可删胶囊；
 * - 键入 `/` 实时过滤并选择带描述的结构化画布技能。
 */

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
} from 'react'
import {
  CANVAS_SKILLS,
  filterCanvasSkills,
  type CanvasSkill,
  type MentionedElementRef,
} from '../skills/catalog'
import { REFERENCE_LIMIT_HINT } from '../referenceAttachment'

export type ComposerPopupMode = 'closed' | 'context' | 'mentions' | 'skills'

export interface AddContextControlHandle {
  /** 在宿主 textarea 中转发键盘事件（ArrowUp/Down/Enter/Tab/Escape）；返回 true 表示已消费 */
  handleEditorKeyDown(event: ReactKeyboardEvent<HTMLElement>): boolean
}

const MAX_VISIBLE_MENTIONS = 12

const ELEMENT_TYPE_BADGE: Readonly<Record<string, string>> = {
  shape: '图形',
  text: '文本',
  connector: '连线',
  image: '图片',
  scene: '场景',
}

export interface ContextChipsRailProps {
  readonly activeSkill: CanvasSkill | null
  readonly onRemoveSkill: () => void
  readonly mentionedElements: readonly MentionedElementRef[]
  readonly onRemoveMention: (id: string) => void
  /** 画布选区自动跟随生成的引用 Chip（取消选择时自动移除，与手动 `@` Chip 区分） */
  readonly selectionElements?: readonly MentionedElementRef[]
  readonly onDismissSelection?: (id: string) => void
  readonly onHoverElement?: (id: string | null) => void
  readonly selectedCount?: number
}

/** 输入框上方已挂载上下文胶囊条（技能、@ 提及节点、自动选区节点或选区计数） */
export function ContextChipsRail({
  activeSkill,
  onRemoveSkill,
  mentionedElements,
  onRemoveMention,
  selectionElements,
  onDismissSelection,
  onHoverElement,
  selectedCount = 0,
}: ContextChipsRailProps) {
  const autoSelection = selectionElements ?? []
  const showLegacySelectionPill = selectionElements === undefined && selectedCount > 0
  if (
    activeSkill === null &&
    mentionedElements.length === 0 &&
    autoSelection.length === 0 &&
    !showLegacySelectionPill
  ) {
    return null
  }
  return (
    <div className="ctx-chips-rail" data-testid="composer-context-chips" aria-label="已关联上下文">
      {activeSkill !== null && (
        <span className="ctx-chip is-skill" data-testid="active-skill-chip">
          <span className="ctx-chip-icon" aria-hidden="true">
            ✦
          </span>
          <span className="ctx-chip-text">{activeSkill.label}</span>
          <button
            type="button"
            className="ctx-chip-remove"
            aria-label={`移除技能 ${activeSkill.label}`}
            onClick={onRemoveSkill}
          >
            ×
          </button>
        </span>
      )}
      {autoSelection.length > 4 ? (
        <span className="ctx-chip is-selection">画布已选 {autoSelection.length} 项</span>
      ) : (
        autoSelection.map((item) => (
          <span
            key={`sel-${item.id}`}
            className="ctx-chip is-selection-chip"
            data-testid={`selection-chip-${item.id}`}
            data-chip-source="selection"
            onMouseEnter={() => onHoverElement?.(item.id)}
            onMouseLeave={() => onHoverElement?.(null)}
          >
            <span className="ctx-chip-icon" aria-hidden="true">
              ▣
            </span>
            <span className="ctx-chip-text">{item.label}</span>
            {onDismissSelection !== undefined && (
              <button
                type="button"
                className="ctx-chip-remove"
                aria-label={`忽略选区元素 ${item.label}`}
                onClick={() => {
                  onHoverElement?.(null)
                  onDismissSelection(item.id)
                }}
              >
                ×
              </button>
            )}
          </span>
        ))
      )}
      {mentionedElements.map((item) => (
        <span
          key={item.id}
          className="ctx-chip is-mention"
          data-testid={`mention-chip-${item.id}`}
          data-chip-source="manual"
          title={item.label}
          onMouseEnter={() => onHoverElement?.(item.id)}
          onMouseLeave={() => onHoverElement?.(null)}
        >
          <span className="ctx-chip-icon" aria-hidden="true">
            @
          </span>
          <span className="ctx-chip-text">{item.label.replace(/^[^「]+「(.+)」/u, '$1')}</span>
          <button
            type="button"
            className="ctx-chip-remove"
            aria-label={`移除提及 ${item.label}`}
            onClick={() => {
              onHoverElement?.(null)
              onRemoveMention(item.id)
            }}
          >
            ×
          </button>
        </span>
      ))}
      {showLegacySelectionPill && (
        <span
          className="ctx-chip is-selection"
          data-testid="composer-selection-pill"
          title="画布当前选中的元素会自动优先注入给 AI"
        >
          画布已选 {selectedCount} 项
        </span>
      )}
    </div>
  )
}

export interface AddContextPopoverProps {
  readonly ref?: Ref<AddContextControlHandle>
  readonly mode: ComposerPopupMode
  readonly onModeChange: (next: ComposerPopupMode) => void
  readonly disabled?: boolean
  readonly canUploadImages?: boolean
  readonly onPickImages: () => void
  readonly canvasElements?: readonly MentionedElementRef[]
  readonly mentionedIds?: ReadonlySet<string>
  readonly onToggleMention?: (element: MentionedElementRef) => void
  readonly onHoverElement?: (id: string | null) => void
  readonly activeSkillId?: string | null
  readonly onSelectSkill: (skill: CanvasSkill) => void
  readonly onAttachText?: () => void
  readonly onImportCanvasFile?: () => void
  readonly onOpenMermaidStudio?: () => void
  /** 外部由键盘键入 `@query` 或 `/query` 驱动的搜索词 */
  readonly inlineQuery?: string
  readonly placement?: 'up' | 'down'
}

/** 单一 `+` 按钮及其关联的三态弹出面板（Add Context / @ 元素提及 / / 画布技能） */
export function AddContextControl({
  ref,
  mode,
  onModeChange,
  disabled = false,
  canUploadImages = true,
  onPickImages,
  canvasElements,
  mentionedIds,
  onToggleMention,
  onHoverElement,
  activeSkillId = null,
  onSelectSkill,
  onAttachText,
  onImportCanvasFile,
  onOpenMermaidStudio,
  inlineQuery,
  placement = 'up',
}: AddContextPopoverProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const onHoverRef = useRef(onHoverElement)
  const onModeChangeRef = useRef(onModeChange)
  const hoveredIdRef = useRef<string | null>(null)
  useEffect(() => {
    onHoverRef.current = onHoverElement
    onModeChangeRef.current = onModeChange
  }, [onHoverElement, onModeChange])

  const emitHover = (id: string | null): void => {
    if (hoveredIdRef.current === id) return
    hoveredIdRef.current = id
    onHoverRef.current?.(id)
  }

  const [localSearch, setLocalSearch] = useState('')
  const [activeState, setActiveState] = useState<{ readonly key: string; readonly index: number }>({
    key: '',
    index: 0,
  })
  const supportsMentions = canvasElements !== undefined && onToggleMention !== undefined
  const effectiveQuery = inlineQuery !== undefined ? inlineQuery : localSearch
  const effectiveMode: ComposerPopupMode = disabled ? 'closed' : mode

  useEffect(() => {
    if (effectiveMode === 'closed') {
      return
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        if (hoveredIdRef.current !== null) {
          hoveredIdRef.current = null
          onHoverRef.current?.(null)
        }
        onModeChangeRef.current('closed')
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (hoveredIdRef.current !== null) {
          hoveredIdRef.current = null
          onHoverRef.current?.(null)
        }
        onModeChangeRef.current('closed')
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null
        onHoverRef.current?.(null)
      }
    }
  }, [effectiveMode])

  const filteredElements = supportsMentions
    ? canvasElements.filter((item) => {
        const q = effectiveQuery.trim().toLowerCase()
        if (q === '') return true
        // 只按可读名称与类型筛选：元素 ID 不再展示，也不再作为筛选依据
        return (
          item.label.toLowerCase().includes(q) ||
          (ELEMENT_TYPE_BADGE[item.type] ?? item.type).toLowerCase().includes(q)
        )
      })
    : []
  const visibleElements = filteredElements.slice(0, MAX_VISIBLE_MENTIONS)
  const hiddenMentionCount = Math.max(0, filteredElements.length - visibleElements.length)

  const filteredSkills = filterCanvasSkills(effectiveQuery)

  const listKey = `${effectiveMode}:${effectiveQuery}`
  const optionCount =
    effectiveMode === 'mentions'
      ? visibleElements.length
      : effectiveMode === 'skills'
        ? filteredSkills.length
        : 0
  const activeIndex =
    optionCount === 0
      ? 0
      : activeState.key === listKey
        ? Math.min(activeState.index, optionCount - 1)
        : 0

  const previewId = effectiveMode === 'mentions' ? (visibleElements[activeIndex]?.id ?? null) : null
  useEffect(() => {
    emitHover(previewId)
    wrapRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [previewId, listKey, activeIndex])

  const selectMentionOption = (item: MentionedElementRef): void => {
    emitHover(null)
    onToggleMention?.(item)
    onModeChange('closed')
  }

  const selectSkillOption = (skill: CanvasSkill): void => {
    onSelectSkill(skill)
    onModeChange('closed')
  }

  const handlePickerKeyDown = (event: ReactKeyboardEvent<HTMLElement>): boolean => {
    if (effectiveMode !== 'mentions' && effectiveMode !== 'skills') {
      return false
    }
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return false
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      emitHover(null)
      onModeChange('closed')
      return true
    }
    if (event.key === 'ArrowDown' && optionCount > 0) {
      event.preventDefault()
      const nextIndex = (activeIndex + 1) % optionCount
      setActiveState({ key: listKey, index: nextIndex })
      if (effectiveMode === 'mentions') {
        emitHover(visibleElements[nextIndex]?.id ?? null)
      }
      return true
    }
    if (event.key === 'ArrowUp' && optionCount > 0) {
      event.preventDefault()
      const nextIndex = (activeIndex - 1 + optionCount) % optionCount
      setActiveState({ key: listKey, index: nextIndex })
      if (effectiveMode === 'mentions') {
        emitHover(visibleElements[nextIndex]?.id ?? null)
      }
      return true
    }
    if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
      if (effectiveMode === 'skills' && optionCount === 0 && inlineQuery !== undefined) {
        onModeChange('closed')
        return false
      }
      event.preventDefault()
      if (effectiveMode === 'mentions') {
        const picked = visibleElements[activeIndex]
        if (picked !== undefined) selectMentionOption(picked)
      } else if (effectiveMode === 'skills') {
        const picked = filteredSkills[activeIndex]
        if (picked !== undefined) selectSkillOption(picked)
      }
      return true
    }
    return false
  }

  useImperativeHandle(ref, () => ({
    handleEditorKeyDown: handlePickerKeyDown,
  }))

  return (
    <div
      className="ctx-add-wrap"
      ref={wrapRef}
      onKeyDown={(event) => {
        if (effectiveMode !== 'context' || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'),
        )
        if (!items.length) return
        event.preventDefault()
        const index = items.findIndex((item) => item === document.activeElement)
        const next =
          event.key === 'ArrowDown' ? index + 1 : index <= 0 ? items.length - 1 : index - 1
        items[next % items.length]?.focus()
      }}
    >
      <button
        type="button"
        className={`ctx-plus-btn${effectiveMode !== 'closed' ? ' active' : ''}`}
        data-testid="composer-add-context-btn"
        aria-label="添加上下文"
        aria-expanded={effectiveMode !== 'closed'}
        aria-haspopup="menu"
        title="添加上下文（图片、@ 提及元素、/ 画布技能、导入）"
        disabled={disabled}
        onClick={() => {
          setLocalSearch('')
          onModeChange(effectiveMode === 'closed' ? 'context' : 'closed')
        }}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {effectiveMode === 'context' && (
        <div
          className={`ctx-popover placement-${placement}`}
          role="menu"
          aria-label="添加上下文"
          data-testid="context-menu"
        >
          <div className="ctx-popover-header">添加上下文</div>

          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            data-testid="ctx-action-image"
            disabled={!canUploadImages}
            onClick={() => {
              onModeChange('closed')
              onPickImages()
            }}
          >
            <span className="ctx-menu-icon" aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <circle cx="9" cy="10" r="1.5" />
                <path d="M21 16l-5-5-6 6-3-3-4 4" />
              </svg>
            </span>
            <span className="ctx-menu-label">上传参考图</span>
            <span className="ctx-menu-meta">支持粘贴</span>
          </button>

          {supportsMentions && (
            <button
              type="button"
              role="menuitem"
              className="ctx-menu-item"
              data-testid="ctx-action-mentions"
              onClick={() => {
                setLocalSearch('')
                onModeChange('mentions')
              }}
            >
              <span className="ctx-menu-icon" aria-hidden="true">
                @
              </span>
              <span className="ctx-menu-label">提及画布元素</span>
              <span className="ctx-menu-meta">{canvasElements.length} 项</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="ctx-menu-item"
            data-testid="ctx-action-skills"
            onClick={() => {
              setLocalSearch('')
              onModeChange('skills')
            }}
          >
            <span className="ctx-menu-icon" aria-hidden="true">
              ✦
            </span>
            <span className="ctx-menu-label">画布技能（Skills）</span>
            <span className="ctx-menu-meta">{CANVAS_SKILLS.length} 个</span>
          </button>

          {onAttachText && (
            <button
              type="button"
              role="menuitem"
              className="ctx-menu-item"
              title={REFERENCE_LIMIT_HINT}
              onClick={() => {
                onModeChange('closed')
                onAttachText()
              }}
            >
              附加代码 / 文本文件
            </button>
          )}
          {onImportCanvasFile !== undefined && (
            <button
              type="button"
              role="menuitem"
              className="ctx-menu-item"
              data-testid="ctx-action-import"
              onClick={() => {
                onModeChange('closed')
                onImportCanvasFile()
              }}
            >
              <span className="ctx-menu-icon" aria-hidden="true">
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M12 15V3M7 8l5-5 5 5M4 21h16" />
                </svg>
              </span>
              <span className="ctx-menu-label">导入画布文档 / 复现包（画布 JSON 或 Mermaid）</span>
              <span className="ctx-menu-meta">.json</span>
            </button>
          )}

          {onOpenMermaidStudio !== undefined && (
            <button
              type="button"
              role="menuitem"
              className="ctx-menu-item"
              data-testid="ctx-action-mermaid"
              onClick={() => {
                onModeChange('closed')
                onOpenMermaidStudio()
              }}
            >
              <span className="ctx-menu-icon" aria-hidden="true">
                ⇄
              </span>
              <span className="ctx-menu-label">Mermaid 双向转换</span>
              <span className="ctx-menu-meta">.mmd</span>
            </button>
          )}
        </div>
      )}

      {effectiveMode === 'mentions' && supportsMentions && (
        <div
          className={`ctx-popover ctx-picker placement-${placement}`}
          data-testid="mention-picker"
        >
          <div className="ctx-picker-head">
            <span>@ 提及画布元素</span>
            {inlineQuery === undefined && (
              <input
                type="text"
                className="ctx-picker-search"
                aria-label="筛选画布元素"
                placeholder="搜索画布元素名称…"
                value={localSearch}
                autoFocus
                onChange={(event) => setLocalSearch(event.target.value)}
                onKeyDown={(event) => {
                  handlePickerKeyDown(event)
                }}
              />
            )}
          </div>
          <div className="ctx-picker-list" role="listbox" aria-label="提及画布元素">
            {visibleElements.length === 0 ? (
              <div className="ctx-picker-empty">
                {canvasElements.length === 0
                  ? '当前画布暂无元素，先创建节点后再使用 @ 提及'
                  : '未找到匹配的画布元素'}
              </div>
            ) : (
              <>
                {visibleElements.map((item, idx) => {
                  const selected = mentionedIds?.has(item.id) ?? false
                  const active = idx === activeIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-active={active ? 'true' : undefined}
                      data-testid={`mention-option-${item.id}`}
                      className={`ctx-picker-option${selected ? ' selected' : ''}${active ? ' is-active' : ''}`}
                      onMouseEnter={() => {
                        setActiveState({ key: listKey, index: idx })
                        emitHover(item.id)
                      }}
                      onMouseMove={() => emitHover(item.id)}
                      onMouseLeave={() => emitHover(null)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectMentionOption(item)}
                    >
                      <span className="ctx-option-badge">
                        {ELEMENT_TYPE_BADGE[item.type] ?? item.type}
                      </span>
                      {/* 选项只显示用户可读名称（类型 + 名称，同名 / 无名元素带方位与序号），不显示元素 ID */}
                      <span className="ctx-option-main">
                        <strong>{item.label}</strong>
                      </span>
                      {selected && <span className="ctx-option-check">✓</span>}
                    </button>
                  )
                })}
                {hiddenMentionCount > 0 && (
                  <div className="ctx-picker-overflow">
                    还有 {hiddenMentionCount} 项，输入关键词进一步筛选
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {effectiveMode === 'skills' && (
        <div
          className={`ctx-popover ctx-picker placement-${placement}`}
          data-testid="skills-picker"
        >
          <div className="ctx-picker-head">
            <span>/ 画布技能（Skills）</span>
            {inlineQuery === undefined && (
              <input
                type="text"
                className="ctx-picker-search"
                aria-label="筛选画布技能"
                placeholder="筛选技能…"
                value={localSearch}
                autoFocus
                onChange={(event) => setLocalSearch(event.target.value)}
                onKeyDown={(event) => {
                  handlePickerKeyDown(event)
                }}
              />
            )}
          </div>
          <div className="ctx-picker-list" role="listbox" aria-label="选择画布技能">
            {filteredSkills.length === 0 ? (
              <div className="ctx-picker-empty">未找到匹配的技能</div>
            ) : (
              filteredSkills.map((skill, idx) => {
                const selected = activeSkillId === skill.id
                const active = idx === activeIndex
                return (
                  <button
                    key={skill.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={active ? 'true' : undefined}
                    data-testid={`skill-option-${skill.id}`}
                    className={`ctx-picker-option is-skill${selected ? ' selected' : ''}${active ? ' is-active' : ''}`}
                    onMouseEnter={() => setActiveState({ key: listKey, index: idx })}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectSkillOption(skill)}
                  >
                    <span className="ctx-option-badge">/{skill.command}</span>
                    <span className="ctx-option-main">
                      <strong>{skill.label}</strong>
                      <span>{skill.description}</span>
                    </span>
                    {selected && <span className="ctx-option-check">✓</span>}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
