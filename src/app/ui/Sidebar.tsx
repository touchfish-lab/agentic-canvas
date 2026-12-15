/**
 * 左侧工作区导航:品牌、全局搜索入口、主导航、最近画布会话列表与协作者身份。
 *
 * 纯展示 + 回调,支持收起折叠以最大化中央画布空间。
 * 画布即主界面(issue #191)起不再有首页:新建、切换、重命名、删除画布与「导入画布文件」都收敛在这里。
 * 「最近画布」列表按更新时间由新到旧排列,每项显示相对更新时间,悬停出现重命名 / 复制 / 删除菜单(issue #154)。
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Kbd } from '@components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@components/ui/tooltip'
import {
  BrandLogoIcon,
  CopyIcon,
  EditIcon,
  FolderIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
  TrashIcon,
  UploadIcon,
} from './icons'
import type { NavSurface, RightTab, WorkbenchView } from './navSemantics'

import { formatCanvasUpdatedClock, formatCanvasUpdatedTime } from '../canvasSessions'
import { formatShortcut, withShortcutHint } from '../shortcutLabel'

/** 相对时间每隔多久重新计算一次(「刚刚」过一分钟要变成「1 分钟前」) */
const RELATIVE_TIME_TICK_MS = 30_000

/** 列表项与菜单之间的间距 */
const ITEM_MENU_GAP = 4

export interface SidebarProps {
  /** 聚焦 Agent 输入框或打开右侧 AI 助手抽屉 */
  readonly onFocusAgent?: () => void
  /** 清空画布,开始一张新画布 */
  readonly onNewCanvas: () => void
  /** 删除本机所有画布与 Agent session */
  readonly onClearAllCanvas: () => void
  /** 切到完整画布编辑器 */
  readonly onShowCanvas?: () => void
  /** 打开修改轨迹:工作台内即右侧「轨迹」标签页 */
  readonly onShowHistory?: () => void
  /** 打开全局命令面板 (Ctrl/Cmd+K) */
  readonly onOpenCommandPalette?: () => void
  /** 导入画布文件(.json / .repro.json):导入为一张新画布并切过去 */
  readonly onImportCanvasFile?: (file: File) => void
  /** 当前视图（保留兼容参数） */
  readonly activeView?: WorkbenchView
  readonly rightTab?: RightTab
  /** 右侧协作面板是否已折叠（保留兼容参数） */
  readonly rightCollapsed?: boolean
  /** 用户最近一次操作所在的面（保留兼容参数） */
  readonly navSurface?: NavSurface
  /** 画布列表,由调用方按更新时间由新到旧排好序 */
  readonly canvases: readonly {
    readonly id: string
    readonly title: string
    readonly active: boolean
    readonly elementCount?: number
    /** 最近一次更新的时间戳;缺省时列表项不显示相对时间 */
    readonly updatedAt?: number
  }[]
  readonly onSwitchCanvas: (id: string) => void
  /** 列表菜单「重命名」:返回 false 表示名称未被接受(为空或与其它画布重名),由上层提示 */
  readonly onRenameCanvas?: (id: string, title: string) => boolean
  /** 列表菜单「复制」 */
  readonly onDuplicateCanvas?: (id: string) => void
  /** 列表菜单「删除」:由上层弹出确认弹窗 */
  readonly onDeleteCanvas?: (id: string) => void
  /** 打开右侧设置抽屉(issue #57) */
  readonly onOpenSettings: () => void
  readonly settingsOpen?: boolean
  readonly userName?: string
  readonly collabSummary?: string
  readonly collapsed?: boolean
  readonly onToggleCollapse?: () => void
}

export function Sidebar({
  onNewCanvas,
  onClearAllCanvas,
  onOpenCommandPalette,
  onImportCanvasFile,
  canvases,
  onSwitchCanvas,
  onRenameCanvas,
  onDuplicateCanvas,
  onDeleteCanvas,
  onOpenSettings,
  settingsOpen = false,
  collabSummary = '单机工作台',
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const showCollabBadge = collabSummary !== '本地编辑' && collabSummary !== '单机工作台'

  // 列表项菜单(同一时刻最多展开一个)与就地重命名,都只是侧栏自己的界面状态
  const [menuCanvasId, setMenuCanvasId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  // 相对时间的参照点:定时前进,列表里的「3 分钟前」才会随时间推移更新
  const [now, setNow] = useState(() => Date.now())
  const sectionRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const activeItemRef = useRef<HTMLDivElement>(null)
  const menuButtonRefs = useRef(new Map<string, HTMLButtonElement>())
  const importInputRef = useRef<HTMLInputElement>(null)

  const hasRelativeTime = canvases.some((canvas) => canvas.updatedAt !== undefined)
  const activeCanvasId = canvases.find((canvas) => canvas.active)?.id
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const keyword = query.trim().toLowerCase()
  const matches = canvases.filter((canvas) => canvas.title.toLowerCase().includes(keyword))
  const index = cursor < matches.length ? cursor : 0
  const candidate = keyword ? matches[index] : undefined
  const searchRef = useRef<HTMLInputElement>(null)
  function resetFilter() {
    setQuery('')
    setCursor(0)
  }
  function chooseCanvas(id: string) {
    resetFilter()
    onSwitchCanvas(id)
  }
  // 画布被删除或复制后,展开中的菜单与重命名框如果已没有对应画布,随之收起
  const menuCanvas =
    menuCanvasId === null ? undefined : canvases.find((canvas) => canvas.id === menuCanvasId)
  const renaming =
    renamingId !== null && canvases.some((canvas) => canvas.id === renamingId) ? renamingId : null
  const hasItemActions =
    onRenameCanvas !== undefined || onDuplicateCanvas !== undefined || onDeleteCanvas !== undefined
  const openMenuCanvasId = menuCanvas?.id ?? null

  useEffect(() => {
    if (collapsed || !hasRelativeTime) return
    const timer = window.setInterval(() => setNow(Date.now()), RELATIVE_TIME_TICK_MS)
    return () => window.clearInterval(timer)
  }, [collapsed, hasRelativeTime])

  // 画布多了以后列表可滚动:当前画布换了、或列表重新排序后,把它滚回可见范围。
  // 只滚动列表自身(scrollTop),不惊动侧栏与页面。
  const listOrderKey = matches.map((canvas) => canvas.id).join('\u0000')
  useLayoutEffect(() => {
    const list = listRef.current
    const item = candidate ? list?.children.item(index) : activeItemRef.current
    if (list === null || !item || list.clientHeight === 0) return
    const listRect = list.getBoundingClientRect()
    const itemRect = item.getBoundingClientRect()
    if (itemRect.top < listRect.top) list.scrollTop += itemRect.top - listRect.top
    else if (itemRect.bottom > listRect.bottom) list.scrollTop += itemRect.bottom - listRect.bottom
  }, [activeCanvasId, listOrderKey, candidate?.id, index])

  // 菜单挂在列表外、贴着对应的画布定位:列表自身滚动时不会把它裁掉;
  // 下方放不下(列表末尾的画布)且上方放得下时改为向上展开
  useLayoutEffect(() => {
    const section = sectionRef.current
    const menu = menuRef.current
    const item =
      openMenuCanvasId === null
        ? null
        : (section?.querySelector<HTMLElement>(
            `.recent-item[data-canvas-id="${openMenuCanvasId}"]`,
          ) ?? null)
    if (section === null || menu === null || item === null) return
    const itemRect = item.getBoundingClientRect()
    const sectionTop = section.getBoundingClientRect().top
    const menuHeight = menu.offsetHeight
    const openUpward =
      window.innerHeight - itemRect.bottom < menuHeight + ITEM_MENU_GAP + 8 &&
      itemRect.top > menuHeight + ITEM_MENU_GAP
    const offset = openUpward
      ? itemRect.top - sectionTop - menuHeight - ITEM_MENU_GAP
      : itemRect.bottom - sectionTop + ITEM_MENU_GAP
    menu.style.top = `${offset}px`
  }, [openMenuCanvasId])

  // 点击菜单与「更多」按钮以外的位置、按 Esc、窗口尺寸变化或列表滚动时收起菜单
  useEffect(() => {
    if (openMenuCanvasId === null) return
    const list = listRef.current
    const closeMenu = () => setMenuCanvasId(null)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.recent-item-menu, .recent-item-menu-btn')) {
        return
      }
      closeMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // 收起后把焦点还给它自己的「更多」按钮,键盘用户不会丢失位置
      if (event.key !== 'Escape') return
      menuButtonRefs.current.get(openMenuCanvasId)?.focus()
      closeMenu()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', closeMenu)
    list?.addEventListener('scroll', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', closeMenu)
      list?.removeEventListener('scroll', closeMenu)
    }
  }, [openMenuCanvasId])

  const toggleMenu = (canvasId: string) => {
    setMenuCanvasId((current) => (current === canvasId ? null : canvasId))
    setRenamingId(null)
  }

  const startRename = (canvas: { readonly id: string; readonly title: string }) => {
    setMenuCanvasId(null)
    setRenameDraft(canvas.title)
    setRenamingId(canvas.id)
  }

  const commitRename = () => {
    if (renaming === null) return
    // 名称没被接受(为空或重名)时由上层提示原因,这里一律结束编辑并保留原名称
    onRenameCanvas?.(renaming, renameDraft)
    setRenamingId(null)
  }

  /** 菜单内的键盘操作:上下方向键在三项之间移动,Home / End 跳到首尾 */
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current
    if (menu === null) return
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    const currentIndex = items.findIndex((item) => item === document.activeElement)
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : step === 0
            ? -1
            : (Math.max(currentIndex, 0) + step + items.length) % items.length
    if (nextIndex < 0) return
    event.preventDefault()
    items[nextIndex]?.focus()
  }

  return (
    <aside
      className={`sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="工作区导航"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="sidebar-brand">
        <div className="brand-mark" aria-hidden="true">
          <BrandLogoIcon size={16} />
        </div>
        {!collapsed && (
          <div className="brand-text">
            <strong>Canvas AI</strong>
          </div>
        )}
        {onToggleCollapse !== undefined && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="sidebar-collapse-btn"
                aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
                title={collapsed ? undefined : collapsed ? '展开侧栏' : '收起侧栏'}
                onClick={() => {
                  resetFilter()
                  onToggleCollapse()
                }}
              >
                <SidebarToggleIcon size={15} />
              </button>
            </TooltipTrigger>
            {collapsed && <TooltipContent side="right">展开侧栏</TooltipContent>}
          </Tooltip>
        )}
      </div>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={collapsed ? '新建画布' : undefined}
            type="button"
            className="new-canvas-btn"
            onClick={onNewCanvas}
            title={collapsed ? undefined : '新建画布'}
          >
            <PlusIcon size={17} />
            {!collapsed && <span>新建画布</span>}
          </button>
        </TooltipTrigger>
        {collapsed && <TooltipContent side="right">新建画布</TooltipContent>}
      </Tooltip>

      {onImportCanvasFile !== undefined && (
        <>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="sidebar-import-btn"
                data-testid="sidebar-import-canvas-btn"
                title={
                  collapsed
                    ? undefined
                    : '导入画布、复现包或 Mermaid 文件（.json / .repro.json / .mmd）'
                }
                aria-label="导入画布、复现包或 Mermaid 文件"
                onClick={() => importInputRef.current?.click()}
              >
                <UploadIcon size={14} />
                {!collapsed && <span>导入画布文件</span>}
              </button>
            </TooltipTrigger>
            {collapsed && <TooltipContent side="right">导入画布文件</TooltipContent>}
          </Tooltip>
          <input
            ref={importInputRef}
            type="file"
            hidden
            accept=".json,.repro.json,.mmd,.mermaid,application/json"
            data-testid="sidebar-import-canvas-input"
            onChange={(event) => {
              const file = event.target.files?.[0]
              // 清空取值:同一个文件再次选择时仍会触发 change
              event.target.value = ''
              if (file !== undefined) onImportCanvasFile(file)
            }}
          />
        </>
      )}

      {onOpenCommandPalette !== undefined && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label={collapsed ? '搜索元素或命令…' : undefined}
              type="button"
              className="sidebar-search-btn"
              onClick={onOpenCommandPalette}
              title={collapsed ? undefined : withShortcutHint('全局命令与元素搜索', ['mod', 'k'])}
            >
              <SearchIcon size={13} />
              {!collapsed && (
                <>
                  <span>搜索元素或命令…</span>
                  <Kbd unstyled>{formatShortcut(['mod', 'k'])}</Kbd>
                </>
              )}
            </button>
          </TooltipTrigger>
          {collapsed && <TooltipContent side="right">搜索元素或命令…</TooltipContent>}
        </Tooltip>
      )}

      {!collapsed && canvases.length > 0 && (
        <div className="sidebar-section sidebar-recent" ref={sectionRef}>
          <div className="sidebar-label">最近画布</div>
          {(canvases.length > 1 || query) && (
            <div className="recent-filter">
              <SearchIcon size={14} />
              <input
                ref={searchRef}
                aria-label="筛选最近画布"
                placeholder="按名称查找"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setCursor(0)
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    resetFilter()
                  } else if (candidate && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault()
                    setCursor(
                      (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) %
                        matches.length,
                    )
                  } else if (candidate && event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                    chooseCanvas(candidate.id)
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  aria-label="清除画布筛选"
                  onClick={() => {
                    resetFilter()
                    searchRef.current?.focus()
                  }}
                >
                  ×
                </button>
              )}
            </div>
          )}
          {keyword && (
            <span className="recent-feedback" role="status">
              {candidate ? (
                <>
                  {index + 1} / {matches.length} · ↑↓ 选择 · 回车打开
                  <span className="sr-only">{candidate.title}</span>
                </>
              ) : (
                '没有匹配的画布，试试更短的名称'
              )}
            </span>
          )}
          <div className="recent-list" ref={listRef}>
            {matches.map((canvas) => {
              const meta = canvas.active
                ? '当前'
                : canvas.elementCount !== undefined
                  ? canvas.elementCount === 0
                    ? '空白'
                    : `${canvas.elementCount} 个元素`
                  : '切换'
              const timeLabel =
                canvas.updatedAt === undefined
                  ? null
                  : formatCanvasUpdatedTime(canvas.updatedAt, now)
              return (
                <div
                  key={canvas.id}
                  ref={canvas.active ? activeItemRef : undefined}
                  data-canvas-id={canvas.id}
                  data-candidate={candidate?.id === canvas.id}
                  className={`recent-item${canvas.active ? ' active' : ''}`}
                  data-testid="recent-canvas-item"
                  onClick={() => chooseCanvas(canvas.id)}
                >
                  {renaming === canvas.id ? (
                    <input
                      type="text"
                      className="recent-rename-input"
                      aria-label="重命名画布"
                      data-testid="recent-canvas-rename-input"
                      value={renameDraft}
                      autoFocus
                      onClick={(event) => event.stopPropagation()}
                      onFocus={(event) => event.target.select()}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(event) => {
                        // 输入法组词过程中的回车是在选词,不是提交
                        if (event.nativeEvent.isComposing) return
                        if (event.key === 'Enter') commitRename()
                        if (event.key === 'Escape') setRenamingId(null)
                      }}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        className="recent-item-main"
                        data-testid="recent-canvas-switch"
                        aria-label={[canvas.title, meta, timeLabel].filter(Boolean).join('，')}
                        aria-current={canvas.active ? 'page' : undefined}
                      >
                        <span className="recent-icon">
                          <FolderIcon size={14} />
                        </span>
                        <span className="recent-text">
                          <span className="recent-name" title={canvas.title}>
                            {canvas.title}
                          </span>
                          <span className="recent-sub">
                            <span className="recent-meta">{meta}</span>
                            {timeLabel !== null && (
                              <span
                                className="recent-time"
                                title={
                                  canvas.updatedAt === undefined
                                    ? undefined
                                    : formatCanvasUpdatedClock(canvas.updatedAt)
                                }
                              >
                                {timeLabel}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                      {hasItemActions && (
                        <button
                          ref={(element) => {
                            if (element === null) menuButtonRefs.current.delete(canvas.id)
                            else menuButtonRefs.current.set(canvas.id, element)
                          }}
                          type="button"
                          className="recent-item-menu-btn"
                          aria-label={`「${canvas.title}」的更多操作`}
                          aria-haspopup="menu"
                          aria-expanded={menuCanvas?.id === canvas.id}
                          title="重命名、复制或删除这张画布"
                          data-testid="recent-canvas-menu-button"
                          onClick={(event) => {
                            event.stopPropagation()
                            toggleMenu(canvas.id)
                          }}
                        >
                          <MoreHorizontalIcon size={16} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            })}
          </div>
          {menuCanvas !== undefined && hasItemActions && (
            <div
              ref={menuRef}
              className="recent-item-menu"
              role="menu"
              aria-label={`「${menuCanvas.title}」的操作`}
              data-testid="recent-canvas-menu"
              onKeyDown={handleMenuKeyDown}
              onBlur={(event) => {
                // 焦点离开菜单(例如按 Tab 移到别处)时收起
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setMenuCanvasId(null)
                }
              }}
            >
              {onRenameCanvas !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  className="recent-item-menu-action"
                  data-testid="recent-canvas-rename"
                  autoFocus
                  onClick={() => startRename(menuCanvas)}
                >
                  <EditIcon size={15} />
                  <span>重命名</span>
                </button>
              )}
              {onDuplicateCanvas !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  className="recent-item-menu-action"
                  data-testid="recent-canvas-duplicate"
                  autoFocus={onRenameCanvas === undefined}
                  onClick={() => {
                    setMenuCanvasId(null)
                    onDuplicateCanvas(menuCanvas.id)
                  }}
                >
                  <CopyIcon size={15} />
                  <span>复制</span>
                </button>
              )}
              {onDeleteCanvas !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  className="recent-item-menu-action is-danger"
                  data-testid="recent-canvas-delete"
                  autoFocus={onRenameCanvas === undefined && onDuplicateCanvas === undefined}
                  onClick={() => {
                    setMenuCanvasId(null)
                    onDeleteCanvas(menuCanvas.id)
                  }}
                >
                  <TrashIcon size={15} />
                  <span>删除</span>
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="clear-all-btn"
            disabled={!!keyword}
            onClick={onClearAllCanvas}
          >
            清空所有画布
          </button>
        </div>
      )}

      <div className="sidebar-spacer" />

      <div className="sidebar-footer">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={`sidebar-settings-btn${settingsOpen ? ' active' : ''}`}
              aria-label="设置"
              aria-expanded={settingsOpen}
              {...(!collapsed ? { title: withShortcutHint('设置', ['mod', ',']) } : {})}
              onClick={onOpenSettings}
            >
              <SettingsIcon size={15} />
              {!collapsed && <span>设置</span>}
              {!collapsed && showCollabBadge && (
                <span className="sidebar-settings-badge">{collabSummary}</span>
              )}
            </button>
          </TooltipTrigger>
          {collapsed && (
            <TooltipContent side="right">{withShortcutHint('设置', ['mod', ','])}</TooltipContent>
          )}
        </Tooltip>
      </div>
    </aside>
  )
}
