/**
 * 全局命令面板 (Ctrl/Cmd+K)：基于 Radix/Linear Command 原语，模糊搜索画布元素与工作台动作。
 *
 * 保留 issue #156 的键盘导航、pointerTrail 悬停仲裁、范围切换与 <mark> 匹配高亮。
 */

import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@components/ui/command'
import { Kbd } from '@components/ui/kbd'
import type { CanvasElement } from '../../shared/element'
import { canReceiveFocus } from '../../canvas/interactions/modalGuard'
import { elementTitle, elementTypeName } from '../../canvas/elementDisplayName'
import { SearchIcon } from './icons'
import { detectKeyboardPlatform, formatShortcut, type KeyboardPlatform } from '../shortcutLabel'

export interface CommandItemMeta {
  readonly id: string
  readonly group: '命令' | '元素'
  readonly label: string
  readonly hint?: string
  readonly shortcut?: readonly string[]
  readonly run: () => void
}

export type CommandItem = CommandItemMeta

export interface CommandPaletteProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly elements: readonly CanvasElement[]
  readonly elementLabels?: Readonly<Record<string, string>>
  readonly commands: readonly Omit<CommandItemMeta, 'group'>[]
  readonly onFocusElement: (id: string) => void
  readonly platform?: KeyboardPlatform
}

interface PointerPosition {
  readonly x: number
  readonly y: number
}

const pointerTrail: { previous: PointerPosition | null; latest: PointerPosition | null } = {
  previous: null,
  latest: null,
}

let pointerTrailWindow: Window | null = null

function ensurePointerTrail(): void {
  if (pointerTrailWindow === window) return
  pointerTrailWindow = window
  window.addEventListener(
    'mousemove',
    (event) => {
      pointerTrail.previous = pointerTrail.latest
      pointerTrail.latest = { x: event.clientX, y: event.clientY }
    },
    true,
  )
}

function isPointerMovement(): boolean {
  const { previous, latest } = pointerTrail
  return (
    previous !== null && latest !== null && (previous.x !== latest.x || previous.y !== latest.y)
  )
}

function searchableText(item: CommandItemMeta, platform: KeyboardPlatform): string {
  const parts = [item.label]
  if (item.hint !== undefined) parts.push(item.hint)
  if (item.shortcut !== undefined) parts.push(formatShortcut(item.shortcut, platform))
  return parts.join('\n').toLowerCase()
}

function revealItem(list: HTMLElement, item: HTMLElement, index: number, count: number): void {
  if (index === 0) {
    list.scrollTop = 0
    return
  }
  if (index === count - 1) {
    list.scrollTop = list.scrollHeight
    return
  }
  const listRect = list.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  const visibleTop = listRect.top + list.clientTop
  const visibleBottom = visibleTop + list.clientHeight
  if (itemRect.top < visibleTop) {
    list.scrollTop -= visibleTop - itemRect.top
  } else if (itemRect.bottom > visibleBottom) {
    list.scrollTop += itemRect.bottom - visibleBottom
  }
}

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
  platform,
}: CommandPaletteProps) {
  if (!open) return null
  return (
    <CommandPaletteDialog
      onClose={onClose}
      elements={elements}
      elementLabels={elementLabels}
      commands={commands}
      onFocusElement={onFocusElement}
      platform={platform}
    />
  )
}

function CommandPaletteDialog({
  onClose,
  elements,
  elementLabels,
  commands,
  onFocusElement,
  platform = detectKeyboardPlatform(),
}: Omit<CommandPaletteProps, 'open'>) {
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const baseId = useId()
  const listId = `${baseId}-list`
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const ranCommandRef = useRef(false)
  const latestRef = useRef(onClose)
  useLayoutEffect(() => {
    latestRef.current = onClose
  })

  useLayoutEffect(() => {
    const previouslyFocused = document.activeElement
    ensurePointerTrail()
    inputRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return
      }
      event.preventDefault()
      latestRef.current()
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (!ranCommandRef.current && canReceiveFocus(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [])

  const [scope, setScope] = useState<'全部' | CommandItemMeta['group']>('全部')
  const terms = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query])
  const items = useMemo(() => {
    const all: (CommandItemMeta & { body?: string; excerpt?: string })[] = [
      ...commands.map((cmd) => ({ ...cmd, group: '命令' as const })),
      ...elements
        .filter((el) => el.type !== 'scene')
        .map((el) => ({
          id: `el-${el.id}`,
          group: '元素' as const,
          label: `定位：${elementCommandLabel(el, elementLabels)}`,
          hint: elementTypeName(el),
          body: terms.length ? elementTitle(el, Infinity) : undefined,
          run: () => onFocusElement(el.id),
        })),
    ]
    if (!terms.length && scope === '全部') return all.slice(0, 14)
    return all.filter((item) => {
      if (scope !== '全部' && item.group !== scope) return false
      const text = searchableText(item, platform)
      const missing = terms.filter((term) => !text.includes(term))
      if (!missing.length) return true
      if (!item.body) return false
      const body = item.body.toLowerCase()
      if (!missing.every((term) => body.includes(term))) return false
      const first = missing[0]!
      const offset = body.indexOf(first)
      const start = Math.max(0, offset - 12)
      const end = offset + first.length + 20
      item.excerpt =
        (start ? '…' : '') + item.body.slice(start, end) + (end < body.length ? '…' : '')
      return true
    })
  }, [commands, elements, elementLabels, onFocusElement, platform, terms, scope])

  const activeIndex = items.findIndex((item) => item.id === activeId)
  const highlightedIndex = activeIndex >= 0 ? activeIndex : 0
  const highlighted = items[highlightedIndex]

  useLayoutEffect(() => {
    itemRefs.current.length = items.length
    const list = listRef.current
    const item = itemRefs.current[highlightedIndex]
    if (list !== null && item !== null && item !== undefined) {
      revealItem(list, item, highlightedIndex, items.length)
    }
  }, [highlightedIndex, items])

  const moveHighlight = (delta: 1 | -1): void => {
    if (items.length === 0) return
    const next = (highlightedIndex + delta + items.length) % items.length
    setActiveId(items[next]?.id ?? null)
  }

  const runItem = (item: CommandItemMeta): void => {
    item.run()
    onClose()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.target instanceof HTMLButtonElement && event.target.closest('.command-scopes')) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter' && highlighted !== undefined) {
      event.preventDefault()
      ranCommandRef.current = true
      runItem(highlighted)
    }
  }

  const highlightOnHover = (item: CommandItemMeta): void => {
    if (!isPointerMovement()) return
    setActiveId(item.id)
  }

  return (
    <CommandDialog open={true} onOpenChange={(next) => !next && onClose()}>
      <Command onKeyDown={handleKeyDown}>
        <CommandInput
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="搜索命令或画布元素"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={items.length > 0}
          aria-controls={items.length > 0 ? listId : undefined}
          aria-activedescendant={
            highlighted === undefined ? undefined : `${baseId}-option-${highlighted.id}`
          }
          data-testid="command-palette-input"
          placeholder="输入画布元素文本、切换视图、主题或思考强度…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveId(null)
          }}
          leadingIcon={<SearchIcon size={15} />}
          trailingSlot={
            <>
              {(terms.length > 0 || scope !== '全部') && (
                <span className="command-count tabular-nums" role="status">
                  {items.length} 项
                </span>
              )}
              <Kbd unstyled className="command-kbd">
                {formatShortcut(['esc'])}
              </Kbd>
            </>
          }
        />
        <div className="command-scopes" role="group" aria-label="搜索范围">
          {(['全部', '命令', '元素'] as const).map((group) => (
            <button
              key={group}
              type="button"
              aria-pressed={scope === group}
              onClick={() => {
                setScope(group)
                setActiveId(null)
                inputRef.current?.focus()
              }}
            >
              {group}
            </button>
          ))}
        </div>
        <CommandList
          role={items.length > 0 ? 'listbox' : undefined}
          id={items.length > 0 ? listId : undefined}
          aria-label={items.length > 0 ? '命令与元素' : undefined}
          ref={listRef}
          data-testid="command-palette-list"
        >
          {items.length === 0 ? (
            <CommandEmpty>
              {scope === '全部'
                ? '未找到匹配的命令或元素'
                : '没有匹配的' + scope + '，试试切换到「全部」'}
            </CommandEmpty>
          ) : (
            items.map((item, index) => {
              const selected = index === highlightedIndex
              return (
                <CommandItem
                  key={item.id}
                  ref={(node) => {
                    itemRefs.current[index] = node
                  }}
                  id={`${baseId}-option-${item.id}`}
                  selected={selected}
                  data-testid="command-item"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => highlightOnHover(item)}
                  onFocus={() => setActiveId(item.id)}
                  onClick={() => {
                    ranCommandRef.current = true
                    runItem(item)
                  }}
                >
                  <span className="command-group-tag">{item.group}</span>
                  <span className="command-item-label">
                    {highlightMatches(item.label, terms)}
                    {item.excerpt && <small>{item.excerpt}</small>}
                  </span>
                  {item.hint !== undefined && (
                    <span className="command-item-hint">{highlightMatches(item.hint, terms)}</span>
                  )}
                  {item.shortcut !== undefined && (
                    <CommandShortcut data-testid="command-item-shortcut">
                      {formatShortcut(item.shortcut, platform)}
                    </CommandShortcut>
                  )}
                </CommandItem>
              )
            })
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

function highlightMatches(label: string, terms: string[]) {
  const text = label.toLowerCase()
  return terms.some((term) => text.includes(term)) ? <mark>{label}</mark> : label
}
