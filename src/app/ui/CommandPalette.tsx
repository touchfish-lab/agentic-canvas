/**
 * 全局命令面板 (Ctrl/Cmd+K):模糊搜索画布元素与常用工作台动作。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasElement } from '../../shared/element'
import { SearchIcon } from './icons'

export interface CommandItem {
  readonly id: string
  readonly group: '命令' | '元素'
  readonly label: string
  readonly hint?: string
  readonly run: () => void
}

export interface CommandPaletteProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly elements: readonly CanvasElement[]
  readonly commands: readonly Omit<CommandItem, 'group'>[]
  readonly onFocusElement: (id: string) => void
}

function labelOf(element: CanvasElement): string {
  if ('text' in element && typeof element.text === 'string' && element.text.trim() !== '') {
    return element.text.trim()
  }
  if (element.type === 'image') return element.alt?.trim() || '图片元素'
  if (element.type === 'scene') return element.title
  return element.id
}

export function CommandPalette({
  open,
  onClose,
  elements,
  commands,
  onFocusElement,
}: CommandPaletteProps) {
  if (!open) return null
  return (
    <CommandPaletteDialog
      onClose={onClose}
      elements={elements}
      commands={commands}
      onFocusElement={onFocusElement}
    />
  )
}

function CommandPaletteDialog({
  onClose,
  elements,
  commands,
  onFocusElement,
}: Omit<CommandPaletteProps, 'open'>) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    window.setTimeout(() => inputRef.current?.focus(), 0)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const items = useMemo(() => {
    const all: CommandItem[] = [
      ...commands.map((cmd) => ({ ...cmd, group: '命令' as const })),
      ...elements
        .filter((el) => el.type !== 'scene')
        .map((el) => ({
          id: `el-${el.id}`,
          group: '元素' as const,
          label: `定位：${labelOf(el)}`,
          hint: el.type,
          run: () => onFocusElement(el.id),
        })),
    ]
    const q = query.trim().toLowerCase()
    if (q === '') return all.slice(0, 14)
    return all
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) || (item.hint?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 16)
  }, [commands, elements, onFocusElement, query])

  return (
    <div
      className="command-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="command-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="全局命令面板"
        data-testid="command-palette"
      >
        <div className="command-search-row">
          <SearchIcon size={16} />
          <input
            ref={inputRef}
            type="text"
            className="command-input"
            aria-label="搜索命令或画布元素"
            placeholder="输入画布元素文本、切换视图、主题或思考强度…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && items[0] !== undefined) {
                event.preventDefault()
                items[0].run()
                onClose()
              }
            }}
          />
          <kbd className="command-kbd">Esc</kbd>
        </div>
        <div className="command-list">
          {items.length === 0 ? (
            <div className="command-empty">未找到匹配的命令或元素</div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="command-item"
                onClick={() => {
                  item.run()
                  onClose()
                }}
              >
                <span className="command-group-tag">{item.group}</span>
                <span className="command-item-label">{item.label}</span>
                {item.hint !== undefined && <span className="command-item-hint">{item.hint}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
