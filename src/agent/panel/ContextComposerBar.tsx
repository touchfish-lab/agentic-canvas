/**
 * 统一智能输入上下文控制条与弹出浮层（参考 Antigravity / Codex / DSH）：
 * - 单一 `+` 按钮唤起「添加上下文」菜单（上传参考图 / @ 提及画布元素 / / 画布技能 / 导入画布）；
 * - 工作台内键入 `@` 实时过滤画布节点、悬停高亮目标并插入可删胶囊；
 * - 键入 `/` 实时过滤并选择带描述的结构化画布技能。
 */

import { useEffect, useRef, useState } from 'react'
import {
  CANVAS_SKILLS,
  filterCanvasSkills,
  type CanvasSkill,
  type MentionedElementRef,
} from '../skills/catalog'

export type ComposerPopupMode = 'closed' | 'context' | 'mentions' | 'skills'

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
  readonly onHoverElement?: (id: string | null) => void
  readonly selectedCount?: number
}

/** 输入框上方已挂载上下文胶囊条（技能、@ 提及节点、当前选区摘要） */
export function ContextChipsRail({
  activeSkill,
  onRemoveSkill,
  mentionedElements,
  onRemoveMention,
  onHoverElement,
  selectedCount = 0,
}: ContextChipsRailProps) {
  if (activeSkill === null && mentionedElements.length === 0 && selectedCount === 0) {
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
      {mentionedElements.map((item) => (
        <span
          key={item.id}
          className="ctx-chip is-mention"
          data-testid={`mention-chip-${item.id}`}
          onMouseEnter={() => onHoverElement?.(item.id)}
          onMouseLeave={() => onHoverElement?.(null)}
        >
          <span className="ctx-chip-icon" aria-hidden="true">
            @
          </span>
          <span className="ctx-chip-text">{item.label}</span>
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
      {selectedCount > 0 && (
        <span
          className="ctx-chip is-selection"
          data-testid="composer-selection-pill"
          title="画布当前选中的元素会自动优先注入给 AI"
        >
          已选 {selectedCount} 项
        </span>
      )}
    </div>
  )
}

export interface AddContextPopoverProps {
  readonly mode: ComposerPopupMode
  readonly onModeChange: (next: ComposerPopupMode) => void
  readonly disabled?: boolean
  readonly canUploadImages?: boolean
  readonly onPickImages: () => void
  readonly canvasElements?: readonly MentionedElementRef[]
  readonly mentionedIds?: ReadonlySet<string>
  readonly onToggleMention?: (element: MentionedElementRef) => void
  readonly onHoverElement?: (id: string | null) => void
  readonly onSelectSkill: (skill: CanvasSkill) => void
  readonly onImportCanvasFile?: () => void
  /** 外部由键盘键入 `@query` 或 `/query` 驱动的搜索词 */
  readonly inlineQuery?: string
  readonly placement?: 'up' | 'down'
}

/** 单一 `+` 按钮及其关联的三态弹出面板（Add Context / @ 元素提及 / / 画布技能） */
export function AddContextControl({
  mode,
  onModeChange,
  disabled = false,
  canUploadImages = true,
  onPickImages,
  canvasElements,
  mentionedIds,
  onToggleMention,
  onHoverElement,
  onSelectSkill,
  onImportCanvasFile,
  inlineQuery,
  placement = 'up',
}: AddContextPopoverProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [localSearch, setLocalSearch] = useState('')
  const supportsMentions = canvasElements !== undefined && onToggleMention !== undefined
  const effectiveQuery = inlineQuery !== undefined ? inlineQuery : localSearch

  useEffect(() => {
    if (mode === 'closed') {
      return
    }
    const onPointerDown = (event: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        onHoverElement?.(null)
        onModeChange('closed')
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onHoverElement?.(null)
        onModeChange('closed')
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [mode, onHoverElement, onModeChange])

  const filteredElements = supportsMentions
    ? canvasElements.filter((item) => {
        const q = effectiveQuery.trim().toLowerCase()
        if (q === '') return true
        return (
          item.label.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          (ELEMENT_TYPE_BADGE[item.type] ?? item.type).toLowerCase().includes(q)
        )
      })
    : []

  const filteredSkills = filterCanvasSkills(effectiveQuery)

  return (
    <div className="ctx-add-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`ctx-plus-btn${mode !== 'closed' ? ' active' : ''}`}
        data-testid="composer-add-context-btn"
        aria-label="添加上下文"
        aria-expanded={mode !== 'closed'}
        aria-haspopup="menu"
        title="添加上下文（图片、@ 提及元素、/ 画布技能、导入）"
        disabled={disabled}
        onClick={() => {
          setLocalSearch('')
          onModeChange(mode === 'closed' ? 'context' : 'closed')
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

      {mode === 'context' && (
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
              <span className="ctx-menu-label">导入画布 / 复现包</span>
              <span className="ctx-menu-meta">.json</span>
            </button>
          )}
        </div>
      )}

      {mode === 'mentions' && supportsMentions && (
        <div
          className={`ctx-popover ctx-picker placement-${placement}`}
          role="listbox"
          aria-label="提及画布元素"
          data-testid="mention-picker"
        >
          <div className="ctx-picker-head">
            <span>@ 提及画布元素</span>
            {inlineQuery === undefined && (
              <input
                type="text"
                className="ctx-picker-search"
                aria-label="筛选画布元素"
                placeholder="搜索节点名称或 ID…"
                value={localSearch}
                autoFocus
                onChange={(event) => setLocalSearch(event.target.value)}
              />
            )}
          </div>
          <div className="ctx-picker-list">
            {filteredElements.length === 0 ? (
              <div className="ctx-picker-empty">
                {canvasElements.length === 0
                  ? '当前画布暂无元素，先创建节点后再使用 @ 提及'
                  : '未找到匹配的画布元素'}
              </div>
            ) : (
              filteredElements.slice(0, 12).map((item) => {
                const selected = mentionedIds?.has(item.id) ?? false
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-testid={`mention-option-${item.id}`}
                    className={`ctx-picker-option${selected ? ' selected' : ''}`}
                    onMouseEnter={() => onHoverElement?.(item.id)}
                    onMouseLeave={() => onHoverElement?.(null)}
                    onClick={() => {
                      onHoverElement?.(null)
                      onToggleMention(item)
                      onModeChange('closed')
                    }}
                  >
                    <span className="ctx-option-badge">
                      {ELEMENT_TYPE_BADGE[item.type] ?? item.type}
                    </span>
                    <span className="ctx-option-main">
                      <strong>{item.label}</strong>
                      <span>{item.id}</span>
                    </span>
                    {selected && <span className="ctx-option-check">✓</span>}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {mode === 'skills' && (
        <div
          className={`ctx-popover ctx-picker placement-${placement}`}
          role="listbox"
          aria-label="选择画布技能"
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
              />
            )}
          </div>
          <div className="ctx-picker-list">
            {filteredSkills.length === 0 ? (
              <div className="ctx-picker-empty">未找到匹配的技能</div>
            ) : (
              filteredSkills.map((skill) => (
                <button
                  key={skill.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  data-testid={`skill-option-${skill.id}`}
                  className="ctx-picker-option is-skill"
                  onClick={() => {
                    onSelectSkill(skill)
                    onModeChange('closed')
                  }}
                >
                  <span className="ctx-option-badge">/{skill.command}</span>
                  <span className="ctx-option-main">
                    <strong>{skill.label}</strong>
                    <span>{skill.description}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
