/**
 * 选中元素上下文浮动工具条:快速换色、多选排布、复制、删除、溯源日志与快捷 AI 指令。
 */

import { CANVAS_COLOR_PRESETS } from '../../canvas/renderer/theme'
import type { CanvasElement } from '../../shared/element'
import { CopyIcon, HistoryIcon, SparklesIcon, TrashIcon } from './icons'
import { computeMultiAlignUpdates, type ElementPatchUpdate } from './layoutHelpers'

export interface SelectionToolbarProps {
  readonly selectedElements: readonly CanvasElement[]
  readonly onUpdateElements: (updates: readonly ElementPatchUpdate[]) => void
  readonly onDuplicateSelected: () => void
  readonly onDeleteSelected: () => void
  readonly onViewHistory: (id: string) => void
  readonly onAskAi: (prompt: string) => void
}

export function SelectionToolbar({
  selectedElements,
  onUpdateElements,
  onDuplicateSelected,
  onDeleteSelected,
  onViewHistory,
  onAskAi,
}: SelectionToolbarProps) {
  if (selectedElements.length === 0) return null
  const shapeSelection = selectedElements.filter((el) => el.type === 'shape')
  const nodeSelection = selectedElements.filter(
    (el) => el.type !== 'connector' && el.type !== 'scene',
  )
  const firstId = selectedElements[0]!.id

  return (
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
          title="复制选中元素 (Ctrl/Cmd+D)"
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
  )
}
