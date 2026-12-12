/**
 * 全局命令面板 (Ctrl/Cmd+K):模糊搜索画布元素与常用工作台动作。
 * 界面上的快捷键文案(含各命令的按键提示)一律经 `shortcutLabel` 按平台格式化。
 * 元素条目只用用户可读名称（类型 + 名称）指代元素，不展示元素 ID。
 *
 * 键盘操作(issue #156):面板打开时默认高亮第一项,`ArrowUp` / `ArrowDown` 在结果中循环移动高亮
 * 并把高亮项滚动到可见,`Enter` 执行高亮项;鼠标悬停与键盘共用同一个高亮,指针移开后方向键
 * 从悬停项继续;`Esc` 关闭面板并把焦点还给打开面板前的元素。
 */

import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import type { CanvasElement } from '../../shared/element'
import { canReceiveFocus } from '../../canvas/interactions/modalGuard'
import { elementTitle, elementTypeName } from '../../canvas/elementDisplayName'
import { SearchIcon } from './icons'
import { detectKeyboardPlatform, formatShortcut, type KeyboardPlatform } from '../shortcutLabel'

export interface CommandItem {
  readonly id: string
  readonly group: '命令' | '元素'
  readonly label: string
  /** 行尾的归类说明(检查器 / 导出 / 元素类型…) */
  readonly hint?: string
  /** 命令的快捷键按键记号,经 `formatShortcut` 按平台格式化后显示在行尾,与帮助面板同一口径 */
  readonly shortcut?: readonly string[]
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
  /** 按键文案使用的平台,缺省按当前浏览器判定 */
  readonly platform?: KeyboardPlatform
}

interface PointerPosition {
  readonly x: number
  readonly y: number
}

/**
 * 指针最近两次移动事件的视口坐标,由挂在 window 捕获阶段的一个监听维护(每个 window 只挂一次)。
 * 结果列表滚动或内容变化后,浏览器会在静止的指针下方补发鼠标事件,这类事件的坐标与上一次完全相同;
 * 据此把「指针真的移动了」和「条目移到了指针下面」区分开,后者不改变键盘高亮。
 */
const pointerTrail: { previous: PointerPosition | null; latest: PointerPosition | null } = {
  previous: null,
  latest: null,
}

let pointerTrailWindow: Window | null = null

/** 开始记录指针轨迹;监听常驻,只做两次赋值 */
function ensurePointerTrail(): void {
  if (pointerTrailWindow === window) return
  pointerTrailWindow = window
  window.addEventListener(
    'mousemove',
    (event) => {
      pointerTrail.previous = pointerTrail.latest
      pointerTrail.latest = { x: event.clientX, y: event.clientY }
    },
    // 捕获阶段:先于界面自己的鼠标处理记下本次事件的坐标
    true,
  )
}

/** 刚派发的这次鼠标事件是否来自指针的真实移动 */
function isPointerMovement(): boolean {
  const { previous, latest } = pointerTrail
  return (
    previous !== null && latest !== null && (previous.x !== latest.x || previous.y !== latest.y)
  )
}

/** 参与搜索匹配的文字:名称、归类说明与快捷键文案(快捷键此前写在归类说明里,同样能被搜到) */
function searchableText(item: CommandItem, platform: KeyboardPlatform): string {
  const parts = [item.label]
  if (item.hint !== undefined) parts.push(item.hint)
  if (item.shortcut !== undefined) parts.push(formatShortcut(item.shortcut, platform))
  return parts.join('\n').toLowerCase()
}

/**
 * 把高亮项带进结果列表的可见范围。
 * 只滚动结果列表自身,不去动页面上的其它滚动容器;高亮在首项 / 末项时直接贴到列表顶端 / 底端,
 * 让两端的留白完整露出(按最小滚动只会滚到条目刚好露出,顶端的留白会被滚出去)。
 */
function revealItem(list: HTMLElement, item: HTMLElement, index: number, count: number): void {
  if (index === 0) {
    list.scrollTop = 0
    return
  }
  if (index === count - 1) {
    // 超出可滚动范围时浏览器会自动截到最大值
    list.scrollTop = list.scrollHeight
    return
  }
  const listRect = list.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  // 列表实际可见的区域:客户区顶端到底端(不含边框)
  const visibleTop = listRect.top + list.clientTop
  const visibleBottom = visibleTop + list.clientHeight
  if (itemRect.top < visibleTop) {
    list.scrollTop -= visibleTop - itemRect.top
  } else if (itemRect.bottom > visibleBottom) {
    list.scrollTop += itemRect.bottom - visibleBottom
  }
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
  // 高亮项的 id;为 null 或已不在当前结果里时,视为高亮第一项
  const [activeId, setActiveId] = useState<string | null>(null)
  const baseId = useId()
  const listId = `${baseId}-list`
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  // 是否执行过命令:执行命令而关闭时不归还焦点,焦点去向由命令自己决定
  const ranCommandRef = useRef(false)
  // 回调每次渲染后同步到 ref:面板的生命周期副作用只执行一次,不随父组件重渲染而重置
  const latestRef = useRef(onClose)
  useLayoutEffect(() => {
    latestRef.current = onClose
  })

  useLayoutEffect(() => {
    // 打开前的焦点元素(此时焦点仍在入口上),关闭时把焦点还给它
    const previouslyFocused = document.activeElement
    ensurePointerTrail()
    inputRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      // 输入法组字期间的 Esc 用于取消候选词,不关闭面板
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
      // 执行命令而关闭时不归还焦点;其余关闭方式(Esc、遮罩、入口开关)把焦点还给打开前的元素
      if (!ranCommandRef.current && canReceiveFocus(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [])

  const [scope, setScope] = useState<'全部' | CommandItem['group']>('全部')
  const terms = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query])
  const items = useMemo(() => {
    const all: (CommandItem & { body?: string; excerpt?: string })[] = [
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
      // 标题只保留前 20 字，正文命中时显示附近上下文，方便辨认同名元素。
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
    // 丢弃已不在结果里的条目节点
    itemRefs.current.length = items.length
    // 高亮项变化或结果集变化后,把高亮项带进列表可见范围(已可见时不动)
    const list = listRef.current
    const item = itemRefs.current[highlightedIndex]
    if (list !== null && item !== null && item !== undefined) {
      revealItem(list, item, highlightedIndex, items.length)
    }
  }, [highlightedIndex, items])

  /** 按方向循环移动高亮:越过末尾回到第一项,越过开头回到末项 */
  const moveHighlight = (delta: 1 | -1): void => {
    if (items.length === 0) return
    const next = (highlightedIndex + delta + items.length) % items.length
    setActiveId(items[next]?.id ?? null)
  }

  /** 执行一条命令并关闭面板(调用处先记下「执行过命令」,见 ranCommandRef) */
  const runItem = (item: CommandItem): void => {
    item.run()
    onClose()
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // 输入法组字期间的按键用于确认候选词,不是对面板的操作
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.target instanceof HTMLButtonElement && event.target.closest('.command-scopes')) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter' && highlighted !== undefined) {
      // 阻止默认行为:焦点落在条目按钮上时不再触发按钮自身的点击,避免同一条命令执行两次
      event.preventDefault()
      ranCommandRef.current = true
      runItem(highlighted)
    }
  }

  /** 指针真的移到某一条目上时高亮跟过去(与键盘共用同一个高亮);条目移到静止的指针下面不算 */
  const highlightOnHover = (item: CommandItem): void => {
    // 指针没有移动时不算悬停:列表滚动或内容变化后浏览器会在指针停留处补发鼠标事件,
    // 若据此改高亮,方向键刚移到的高亮会被顶掉,面板刚打开时的默认高亮也会被抢走
    if (!isPointerMovement()) return
    setActiveId(item.id)
  }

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
        onKeyDown={handleKeyDown}
      >
        <div className="command-search-row">
          <SearchIcon size={16} />
          <input
            ref={inputRef}
            type="text"
            className="command-input"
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
              // 结果集随查询变化:高亮回到新的第一项
              setActiveId(null)
            }}
          />
          {(terms.length > 0 || scope !== '全部') && (
            <span className="command-count" role="status">
              {items.length} 项
            </span>
          )}
          <kbd className="command-kbd">{formatShortcut(['esc'])}</kbd>
        </div>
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
        <div
          className="command-list"
          role={items.length > 0 ? 'listbox' : undefined}
          id={items.length > 0 ? listId : undefined}
          aria-label={items.length > 0 ? '命令与元素' : undefined}
          ref={listRef}
          data-testid="command-palette-list"
        >
          {items.length === 0 ? (
            <div className="command-empty">
              {scope === '全部'
                ? '未找到匹配的命令或元素'
                : '没有匹配的' + scope + '，试试切换到「全部」'}
            </div>
          ) : (
            items.map((item, index) => {
              const selected = index === highlightedIndex
              return (
                <button
                  key={item.id}
                  ref={(node) => {
                    itemRefs.current[index] = node
                  }}
                  id={`${baseId}-option-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="command-item"
                  data-testid="command-item"
                  // 按下时不把焦点移出输入框:点击条目仍然执行命令,拖开取消后可以继续输入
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
                    <kbd className="command-item-shortcut" data-testid="command-item-shortcut">
                      {formatShortcut(item.shortcut, platform)}
                    </kbd>
                  )}
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

// 整个命中字段一起标记，保留连续的可读名称与复制文本。
function highlightMatches(label: string, terms: string[]) {
  const text = label.toLowerCase()
  return terms.some((term) => text.includes(term)) ? <mark>{label}</mark> : label
}
