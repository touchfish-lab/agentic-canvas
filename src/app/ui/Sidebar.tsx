/**
 * 左侧工作区导航:品牌、全局搜索入口、主导航、最近画布会话列表与协作者身份。
 *
 * 纯展示 + 回调,支持收起折叠以最大化中央画布空间。
 */

import {
  ActivityIcon,
  FolderIcon,
  GridIcon,
  HistoryIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SidebarToggleIcon,
  SparklesIcon,
} from './icons'

export interface SidebarProps {
  /** 聚焦 Agent 输入框或打开右侧 AI 协作舱 */
  readonly onFocusAgent: () => void
  /** 清空画布,开始一张新画布 */
  readonly onNewCanvas: () => void
  /** 删除本机所有画布与 Agent session */
  readonly onClearAllCanvas: () => void
  /** 切到完整画布编辑器 */
  readonly onShowCanvas: () => void
  /** 回到专注对话流并定位执行记录 */
  readonly onShowHistory: () => void
  /** 直接打开工作台右侧操作日志标签页 */
  readonly onShowAudit?: () => void
  /** 打开全局命令面板 (Ctrl/Cmd+K) */
  readonly onOpenCommandPalette?: () => void
  readonly activeView: 'feed' | 'canvas' | null
  readonly rightTab?: 'inspector' | 'agent' | 'audit'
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
  onShowAudit,
  onOpenCommandPalette,
  activeView,
  rightTab = 'inspector',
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
          title="全局命令与元素搜索 (Ctrl/Cmd+K)"
        >
          <SearchIcon size={13} />
          <span>搜索元素或命令…</span>
          <kbd>⌘K</kbd>
        </button>
      )}

      <nav className="sidebar-nav" aria-label="主导航">
        <button
          type="button"
          className={`nav-item${activeView === 'canvas' && rightTab !== 'audit' ? ' active' : ''}`}
          aria-current={activeView === 'canvas' ? 'page' : undefined}
          title="画布工作区"
          onClick={onShowCanvas}
        >
          <GridIcon size={16} />
          {!collapsed && <span>画布</span>}
        </button>
        <button
          type="button"
          className={`nav-item${activeView === 'feed' || (activeView === 'canvas' && rightTab === 'agent') ? ' active' : ''}`}
          aria-current={activeView === 'feed' ? 'page' : undefined}
          title="AI 协作"
          onClick={onFocusAgent}
        >
          <SparklesIcon size={16} />
          {!collapsed && (
            <>
              <span>Agent</span>
              <span className="nav-new">AI</span>
            </>
          )}
        </button>
        {onShowAudit !== undefined && workspaceStarted && (
          <button
            type="button"
            className={`nav-item${activeView === 'canvas' && rightTab === 'audit' ? ' active' : ''}`}
            title="人机协同操作日志"
            onClick={onShowAudit}
          >
            <ActivityIcon size={16} />
            {!collapsed && <span>操作日志</span>}
          </button>
        )}
        <button
          type="button"
          className="nav-item"
          title="专注对话与执行历史"
          onClick={onShowHistory}
        >
          <HistoryIcon size={16} />
          {!collapsed && <span>执行历史</span>}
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
