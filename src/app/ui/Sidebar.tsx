/**
 * 左侧工作区导航:品牌、全局搜索入口、主导航、最近画布会话列表与协作者身份。
 *
 * 纯展示 + 回调,支持收起折叠以最大化中央画布空间。
 */

import {
  FolderIcon,
  GridIcon,
  HistoryIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SparklesIcon,
} from './icons'
import {
  NAV_LABELS,
  resolveActiveNav,
  type NavId,
  type NavSurface,
  type RightTab,
  type WorkbenchView,
} from './navSemantics'

import { formatShortcut, withShortcutHint } from '../shortcutLabel'

export interface SidebarProps {
  /** 聚焦 Agent 输入框或打开右侧 AI 协作舱 */
  readonly onFocusAgent: () => void
  /** 清空画布,开始一张新画布 */
  readonly onNewCanvas: () => void
  /** 删除本机所有画布与 Agent session */
  readonly onClearAllCanvas: () => void
  /** 切到完整画布编辑器 */
  readonly onShowCanvas: () => void
  /** 打开执行历史:工作台内即右侧「操作日志」标签页 */
  readonly onShowHistory: () => void
  /** 打开全局命令面板 (Ctrl/Cmd+K) */
  readonly onOpenCommandPalette?: () => void
  /** 当前视图;首页尚未进入工作区时为 null,此时不高亮任何导航项 */
  readonly activeView: WorkbenchView | null
  readonly rightTab?: RightTab
  /** 右侧协作面板是否已折叠，用于准确同步主导航高亮态 */
  readonly rightCollapsed?: boolean
  /** 用户最近一次操作所在的面(画布 / 右侧面板),画布与右侧面板同屏时据此决定高亮哪一项 */
  readonly navSurface?: NavSurface
  /** 首页只保留入口, 画布列表进入工作区后高亮扩展 */
  readonly workspaceStarted: boolean
  readonly canvases: readonly {
    readonly id: string
    readonly title: string
    readonly active: boolean
    readonly elementCount?: number
  }[]
  readonly onSwitchCanvas: (id: string) => void
  /** 打开右侧设置抽屉(issue #57) */
  readonly onOpenSettings: () => void
  readonly settingsOpen?: boolean
  readonly userName?: string
  readonly collabSummary?: string
  readonly collapsed?: boolean
  readonly onToggleCollapse?: () => void
}

export function Sidebar({
  onFocusAgent,
  onNewCanvas,
  onClearAllCanvas,
  onShowCanvas,
  onShowHistory,
  onOpenCommandPalette,
  activeView,
  rightTab = 'agent',
  rightCollapsed = false,
  navSurface = 'canvas',
  workspaceStarted,
  canvases,
  onSwitchCanvas,
  onOpenSettings,
  settingsOpen = false,
  userName = '本地创作者',
  collabSummary = '单机工作台',
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const avatarInitial = userName.trim().slice(0, 1).toUpperCase() || 'U'

  // 高亮完全由视图状态推导(见 navSemantics),点哪个导航项、在哪里操作,高亮就如实跟到哪里
  const activeNav =
    activeView === null
      ? null
      : resolveActiveNav({ view: activeView, rightTab, rightCollapsed, surface: navSurface })
  const navItemClass = (id: NavId) => `nav-item${activeNav === id ? ' active' : ''}`
  const navCurrent = (id: NavId) => (activeNav === id ? 'page' : undefined)

  return (
    <aside
      className={`sidebar${collapsed ? ' is-collapsed' : ''}`}
      aria-label="工作区导航"
      data-collapsed={collapsed ? 'true' : undefined}
    >
      <div className="sidebar-brand">
        <div className="brand-mark">
          <SparklesIcon size={18} />
        </div>
        {!collapsed && (
          <div className="brand-text">
            <strong>Canvas AI</strong>
            <span>智能协作画布工作台</span>
          </div>
        )}
        {onToggleCollapse !== undefined && workspaceStarted && (
          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            title={collapsed ? '展开侧栏' : '收起侧栏'}
            onClick={onToggleCollapse}
          >
            <SidebarToggleIcon size={15} />
          </button>
        )}
      </div>

      <button type="button" className="new-canvas-btn" onClick={onNewCanvas} title="新建画布">
        <PlusIcon size={17} />
        {!collapsed && <span>新建画布</span>}
      </button>

      {!collapsed && onOpenCommandPalette !== undefined && workspaceStarted && (
        <button
          type="button"
          className="sidebar-search-btn"
          onClick={onOpenCommandPalette}
          title={withShortcutHint('全局命令与元素搜索', ['mod', 'k'])}
        >
          <SearchIcon size={13} />
          <span>搜索元素或命令…</span>
          <kbd>{formatShortcut(['mod', 'k'])}</kbd>
        </button>
      )}

      <nav className="sidebar-nav" aria-label="主导航">
        <button
          type="button"
          className={navItemClass('canvas')}
          aria-current={navCurrent('canvas')}
          data-testid="nav-canvas"
          title="画布工作区"
          onClick={onShowCanvas}
        >
          <GridIcon size={16} />
          {!collapsed && <span>{NAV_LABELS.canvas}</span>}
        </button>
        <button
          type="button"
          className={navItemClass('agent')}
          aria-current={navCurrent('agent')}
          data-testid="nav-agent"
          title={NAV_LABELS.agent}
          onClick={onFocusAgent}
        >
          <SparklesIcon size={16} />
          {!collapsed && (
            <>
              <span>{NAV_LABELS.agent}</span>
              <span className="nav-new">AI</span>
            </>
          )}
        </button>
        <button
          type="button"
          className={navItemClass('history')}
          aria-current={navCurrent('history')}
          data-testid="nav-history"
          title="执行历史：打开右侧操作日志"
          onClick={onShowHistory}
        >
          <HistoryIcon size={16} />
          {!collapsed && <span>{NAV_LABELS.history}</span>}
        </button>
      </nav>

      {!collapsed && (
        <div className="sidebar-section sidebar-recent">
          <div className="sidebar-label">最近画布</div>
          <div className="recent-list">
            {canvases.map((canvas) => (
              <button
                key={canvas.id}
                type="button"
                data-canvas-id={canvas.id}
                className={`recent-item${canvas.active ? ' active' : ''}`}
                aria-current={canvas.active ? 'page' : undefined}
                onClick={() => onSwitchCanvas(canvas.id)}
              >
                <span className="recent-icon">
                  <FolderIcon size={14} />
                </span>
                <span className="recent-name">{canvas.title}</span>
                <span className="recent-meta">
                  {canvas.active
                    ? '当前'
                    : canvas.elementCount !== undefined
                      ? `${canvas.elementCount} 项`
                      : '切换'}
                </span>
              </button>
            ))}
          </div>
          <button type="button" className="clear-all-btn" onClick={onClearAllCanvas}>
            清空所有画布
          </button>
        </div>
      )}

      <div className="sidebar-spacer" />

      <div className="sidebar-footer">
        <div className="user-chip">
          <div className="avatar" title={userName}>
            {avatarInitial}
          </div>
          {!collapsed && (
            <div className="user-meta">
              <strong>{userName}</strong>
              <span>{collabSummary}</span>
            </div>
          )}
          <button
            type="button"
            className={`user-settings${settingsOpen ? ' active' : ''}`}
            aria-label="设置"
            aria-expanded={settingsOpen}
            title="设置"
            onClick={onOpenSettings}
          >
            <SettingsIcon size={16} />
          </button>
        </div>
      </div>
    </aside>
  )
}
