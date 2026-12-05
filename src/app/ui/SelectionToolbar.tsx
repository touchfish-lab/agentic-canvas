/**
 * 选中元素上下文浮动工具条:快速换色、多选排布、复制、删除、溯源日志与快捷 AI 指令。
 */

import { useState, type FormEvent } from 'react'
import { CANVAS_COLOR_PRESETS } from '../../canvas/renderer/theme'
import type { CanvasElement } from '../../shared/element'
import { CopyIcon, HistoryIcon, SparklesIcon, TrashIcon } from './icons'

import { withShortcutHint } from '../shortcutLabel'
import { computeMultiAlignUpdates, type ElementPatchUpdate } from './layoutHelpers'

export interface SelectionToolbarProps {
  readonly selectedElements: readonly CanvasElement[]
  readonly onUpdateElements: (updates: readonly ElementPatchUpdate[]) => void
  readonly onDuplicateSelected: () => void
  readonly onDeleteSelected: () => void
  readonly onViewHistory: (id: string) => void
  readonly onAskAi: (prompt: string) => void
  /** 就地微调提交回调（未传时回退至 onAskAi） */
  readonly onInlineAskAi?: (prompt: string) => void
}

const INLINE_QUICK_ACTIONS: readonly { readonly label: string; readonly prompt: string }[] = [
  { label: '精简文案', prompt: '请精简所选元素的文字表达，使其更凝练易读，保持原核心含义。' },
  { label: '扩展关联节点', prompt: '请围绕所选元素补充 1 至 2 个关联节点并自动建立连线。' },
  { label: '统一排版风格', prompt: '请统一优化所选元素的尺寸、间距与配色层次。' },
]

function SelectionToolbarContent({
  selectedElements,
  onUpdateElements,
  onDuplicateSelected,
  onDeleteSelected,
  onViewHistory,
  onAskAi,
  onInlineAskAi,
}: SelectionToolbarProps) {
  const [inlineOpen, setInlineOpen] = useState(false)
  const [inlinePrompt, setInlinePrompt] = useState('')
  const shapeSelection = selectedElements.filter((el) => el.type === 'shape')
  const nodeSelection = selectedElements.filter(
    (el) => el.type !== 'connector' && el.type !== 'scene',
  )
  const firstId = selectedElements[0]!.id
  const submitInline = onInlineAskAi ?? onAskAi

  const triggerInlinePrompt = (prompt: string) => {
    const trimmed = prompt.trim()
    if (trimmed === '') return
    setInlinePrompt('')
    setInlineOpen(false)
    submitInline(trimmed)
  }

  const handleInlineSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    triggerInlinePrompt(inlinePrompt)
  }

  return (
    <div className="selection-toolbar-wrap">
      <div
        className="selection-toolbar"
        data-testid="selection-toolbar"
        role="toolbar"
        aria-label="选中元素快捷操作"
      >
        <span className="selbar-count">已选 {selectedElements.length}</span>

        {shapeSelection.length > 0 && (
          <>
            <span className="selbar-divider" aria-hidden="true" />
            <div className="selbar-swatches" aria-label="快速换色">
              {CANVAS_COLOR_PRESETS.slice(0, 6).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="selbar-swatch"
                  title={preset.label}
                  aria-label={`填充 ${preset.label}`}
                  style={{ background: preset.fill, borderColor: preset.stroke }}
                  onClick={() =>
                    onUpdateElements(
                      shapeSelection.map((el) => ({
                        elementId: el.id,
                        patch: {
                          style: {
                            ...el.style,
                            fill: preset.fill,
                            stroke: preset.stroke,
                            color: preset.color,
                          },
                        },
                      })),
                    )
                  }
                />
              ))}
            </div>
          </>
        )}

        {nodeSelection.length >= 2 && (
          <>
            <span className="selbar-divider" aria-hidden="true" />
            <button
              type="button"
              className="selbar-btn"
              title="水平居中排布"
              onClick={() => {
                const updates = computeMultiAlignUpdates(nodeSelection, 'center-x')
                if (updates.length > 0) onUpdateElements(updates)
              }}
            >
              水平居中
            </button>
            <button
              type="button"
              className="selbar-btn"
              title="垂直居中排布"
              onClick={() => {
                const updates = computeMultiAlignUpdates(nodeSelection, 'center-y')
                if (updates.length > 0) onUpdateElements(updates)
              }}
            >
              垂直居中
            </button>
          </>
        )}

        <span className="selbar-divider" aria-hidden="true" />

        {nodeSelection.length > 0 && (
          <button
            type="button"
            className="selbar-icon-btn"
            title={withShortcutHint('复制选中元素', ['mod', 'd'])}
            aria-label="复制选中元素"
            onClick={onDuplicateSelected}
          >
            <CopyIcon size={14} />
          </button>
        )}
        <button
          type="button"
          className="selbar-icon-btn"
          title="在操作日志中追溯修改历史"
          aria-label="查看元素操作日志"
          onClick={() => onViewHistory(firstId)}
        >
          <HistoryIcon size={14} />
        </button>
        <button
          type="button"
          className="selbar-icon-btn danger"
          title="删除选中元素"
          aria-label="删除选中元素"
          onClick={onDeleteSelected}
        >
          <TrashIcon size={14} />
        </button>

        <span className="selbar-divider" aria-hidden="true" />

        <button
          type="button"
          className={`selbar-inline-btn${inlineOpen ? ' active' : ''}`}
          data-testid="selection-inline-ai-toggle"
          aria-expanded={inlineOpen}
          title="在选中节点旁直接下达局部 AI 微调指令"
          onClick={() => setInlineOpen((prev) => !prev)}
        >
          就地微调
        </button>

        <button
          type="button"
          className="selbar-ai-btn"
          data-testid="selection-ask-ai"
          onClick={() =>
            onAskAi(
              selectedElements.length > 1
                ? `请结合画布上下文解释这 ${selectedElements.length} 个选中元素之间的关系，并优化它们的排布与文案表达。`
                : '请帮我润色当前选中元素的文案，并建议合适的关联节点扩展方案。',
            )
          }
        >
          <SparklesIcon size={13} />
          交由 AI 优化
        </button>
      </div>

      {inlineOpen && (
        <div
          className="selbar-inline-ai-panel"
          data-testid="selection-inline-ai-panel"
          role="region"
          aria-label="节点就地 AI 微调"
        >
          <div className="selbar-inline-ai-chips">
            {INLINE_QUICK_ACTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="selbar-inline-chip"
                onClick={() => triggerInlinePrompt(item.prompt)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <form className="selbar-inline-ai-form" onSubmit={handleInlineSubmit}>
            <input
              type="text"
              className="selbar-inline-ai-input"
              data-testid="selection-inline-ai-input"
              aria-label="输入针对选中元素的局部修改指令"
              placeholder="针对选中元素输入局部微调指令…"
              value={inlinePrompt}
              onChange={(event) => setInlinePrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setInlineOpen(false)
                }
              }}
            />
            <button
              type="submit"
              className="selbar-inline-ai-submit"
              data-testid="selection-inline-ai-submit"
              disabled={inlinePrompt.trim() === ''}
            >
              应用
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

export function SelectionToolbar(props: SelectionToolbarProps) {
  if (props.selectedElements.length === 0) return null
  const selectionKey = props.selectedElements.map((el) => el.id).join(',')
  return <SelectionToolbarContent key={selectionKey} {...props} />
}
