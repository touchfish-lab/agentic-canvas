/**
 * 全局命令面板 (Ctrl/Cmd+K):模糊搜索画布元素与常用工作台动作。
 * 界面上的快捷键文案(含各命令的按键提示)一律经 `shortcutLabel` 按平台格式化。
 * 元素条目只用用户可读名称（类型 + 名称）指代元素，不展示元素 ID。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasElement } from '../../shared/element'
import { elementTitle, elementTypeName } from '../../canvas/elementDisplayName'
import { SearchIcon } from './icons'

import { formatShortcut } from '../shortcutLabel'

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
  /** 元素的用户可读名称（元素 ID → 名称），由 describeElements 生成；缺省时条目只显示类型与名称 */
  readonly elementLabels?: Readonly<Record<string, string>>
  readonly commands: readonly Omit<CommandItem, 'group'>[]
  readonly onFocusElement: (id: string) => void
}

/** 元素条目的名称：优先取传入的可读名称（同名 / 无名元素带方位与序号），否则取类型与名称 */
function elementCommandLabel(
  element: CanvasElement,
  labels?: Readonly<Record<string, string>>,
): string {
  return labels?.[element.id] ?? (elementTitle(element) || elementTypeName(element))
}

export function CommandPalette({
  open,
  onClose,
  elements,
  elementLabels,
  commands,
  onFocusElement,
}: CommandPaletteProps) {
  if (!open) return null
  return (
    <CommandPaletteDialog
      onClose={onClose}
      elements={elements}
      elementLabels={elementLabels}
      commands={commands}
      onFocusElement={onFocusElement}
    />
  )
}

function CommandPaletteDialog({
  onClose,
  elements,
  elementLabels,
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
          // 无标题元素不再退回元素 ID，而是「方位的类型」或带序号的可读名称
          label: `定位：${elementCommandLabel(el, elementLabels)}`,
          // 类型提示用中文名（矩形 / 文本 / 图片…），不露出内部类型标识
          hint: elementTypeName(el),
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
  }, [commands, elements, elementLabels, onFocusElement, query])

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
          <kbd className="command-kbd">{formatShortcut(['esc'])}</kbd>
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
