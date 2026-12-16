/**
 * 工作台顶栏（Linear 44px 紧凑顶栏）：
 * 左侧承载可点击重命名的画布标题与实时保存状态；右侧承载撤销重做、来源开关、协作、抽屉、命令面板、更多操作与协作者头像。
 */

import type { ReactNode, RefObject } from 'react'
import type { CollabStatus } from '../../canvas/collab'
import type { SaveStatus } from '../saveStatus'
import { canExportBackup, canRetrySave, saveStatusText, saveStatusTitle } from '../saveStatus'
import { formatShortcut, withShortcutHint } from '../shortcutLabel'
import type { ThemePreset, ThemePresetId } from '../themePresets'
import type { WorkspaceTheme } from '../workspaceTheme'
import {
  EditIcon,
  GridIcon,
  HelpIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  RedoIcon,
  SearchIcon,
  ShareIcon,
  UndoIcon,
} from './icons'
import { AI_COLLAB_LABEL, DRAWER_LABEL, type WorkbenchView } from './navSemantics'
import { ThemePickerPopover } from './ThemePickerPopover'

export interface WorkspaceTopbarProps {
  readonly view: WorkbenchView
  readonly title: string
  readonly editingTitle: boolean
  readonly titleDraft: string
  readonly onTitleDraftChange: (value: string) => void
  readonly onStartRenameTitle: () => void
  readonly onCommitRenameTitle: (focusNext: boolean) => void
  readonly onCancelRenameTitle: () => void
  readonly saveStatus: SaveStatus
  readonly elementCount: number
  readonly onRetrySave: () => void
  readonly onExportBackup: () => void
  readonly modeWarning?: string
  readonly restoreWarning?: string
  readonly sessionsWarning?: string
  readonly onBackToCanvas: () => void
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly onUndo: () => void
  readonly onRedo: () => void
  readonly attributionEnabled: boolean
  readonly onToggleAttribution: () => void
  readonly narrowViewport: boolean
  readonly collabStatus: CollabStatus
  readonly collabButtonLabel: string
  readonly collabMenuHint: string
  readonly collabMenuOpen: boolean
  readonly onToggleCollabMenu: () => void
  readonly collabPopover: ReactNode
  readonly rightCollapsed: boolean
  readonly onToggleRightDrawer: () => void
  readonly commandPaletteBtnRef: RefObject<HTMLButtonElement | null>
  readonly onOpenCommandPalette: () => void
  readonly canvasMoreBtnRef: RefObject<HTMLButtonElement | null>
  readonly canvasMoreOpen: boolean
  readonly detachedPopoverOpen: boolean
  readonly onToggleCanvasMore: () => void
  readonly onOpenCollabFromMore: () => void
  readonly onOpenExportFromMore: () => void
  readonly onOpenMermaidFromMore?: () => void
  readonly onOpenThemeFromMore: () => void
  readonly onTriggerZenFromMore: () => void
  readonly onOpenFeedFromMore: () => void
  readonly onCloseCanvasFromMore: () => void
  readonly closeCanvasDescription: string
  readonly exportPopover: ReactNode
  readonly themePickerOpen: boolean
  readonly themeMode: WorkspaceTheme
  readonly onThemeModeChange: (mode: WorkspaceTheme) => void
  readonly activePreset: ThemePreset
  readonly onSelectPreset: (id: ThemePresetId) => void
  readonly shortcutsHelpBtnRef: RefObject<HTMLButtonElement | null>
  readonly onOpenShortcutsHelp: () => void
  readonly userName: string
  readonly onPeerHover: (actorId: string) => void
  readonly onPeerHoverEnd: () => void
  readonly onPeerFocus: (actorId: string) => void
  readonly onPeerBlur: () => void
}

export function WorkspaceTopbar({
  view,
  title,
  editingTitle,
  titleDraft,
  onTitleDraftChange,
  onStartRenameTitle,
  onCommitRenameTitle,
  onCancelRenameTitle,
  saveStatus,
  elementCount,
  onRetrySave,
  onExportBackup,
  modeWarning,
  restoreWarning,
  sessionsWarning,
  onBackToCanvas,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  attributionEnabled,
  onToggleAttribution,
  narrowViewport,
  collabStatus,
  collabButtonLabel,
  collabMenuHint,
  collabMenuOpen,
  onToggleCollabMenu,
  collabPopover,
  rightCollapsed,
  onToggleRightDrawer,
  commandPaletteBtnRef,
  onOpenCommandPalette,
  canvasMoreBtnRef,
  canvasMoreOpen,
  detachedPopoverOpen,
  onToggleCanvasMore,
  onOpenCollabFromMore,
  onOpenExportFromMore,
  onOpenMermaidFromMore,
  onOpenThemeFromMore,
  onTriggerZenFromMore,
  onOpenFeedFromMore,
  onCloseCanvasFromMore,
  closeCanvasDescription,
  exportPopover,
  themePickerOpen,
  themeMode,
  onThemeModeChange,
  activePreset,
  onSelectPreset,
  shortcutsHelpBtnRef,
  onOpenShortcutsHelp,
  userName,
  onPeerHover,
  onPeerHoverEnd,
  onPeerFocus,
  onPeerBlur,
}: WorkspaceTopbarProps) {
  return (
    <header className="topbar">
      <div className="doc-meta">
        <div className="doc-title-row">
          {editingTitle ? (
            <input
              type="text"
              className="doc-title-input"
              aria-label="重命名画布"
              autoFocus
              value={titleDraft}
              onChange={(event) => onTitleDraftChange(event.target.value)}
              onBlur={() => onCommitRenameTitle(false)}
              onKeyDown={(event) => {
                // 输入法组词过程中的回车是在选词,不是提交
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter') onCommitRenameTitle(true)
                if (event.key === 'Escape') onCancelRenameTitle()
              }}
            />
          ) : (
            <div className="doc-title-edit">
              <h1
                data-testid="canvas-title"
                title={title}
                aria-describedby="canvas-title-edit-hint"
                onClick={onStartRenameTitle}
              >
                {title}
                <EditIcon size={13} className="doc-title-edit-icon" />
              </h1>
              <span
                className="doc-title-edit-hint"
                role="tooltip"
                id="canvas-title-edit-hint"
                data-testid="canvas-title-edit-hint"
              >
                点击重命名画布
              </span>
            </div>
          )}

          <span
            className={`autosave${saveStatus.kind === 'saved' ? '' : ` is-${saveStatus.kind}`}`}
            data-testid="save-status"
            data-save-state={saveStatus.kind}
          >
            <span className="autosave-dot" />
            <span className="autosave-state" aria-live="polite" title={saveStatusTitle(saveStatus)}>
              {saveStatusText(saveStatus)}
            </span>
            {elementCount > 0 && (
              <>
                <span className="autosave-sep" aria-hidden="true">
                  ·
                </span>
                <span className="autosave-count">元素 {elementCount}</span>
              </>
            )}
            {canRetrySave(saveStatus) && (
              <button
                type="button"
                className="autosave-action"
                data-testid="save-retry-btn"
                onClick={onRetrySave}
              >
                重试
              </button>
            )}
            {canExportBackup(saveStatus) && (
              <button
                type="button"
                className="autosave-action"
                data-testid="save-export-backup-btn"
                onClick={onExportBackup}
              >
                导出备份
              </button>
            )}
          </span>
        </div>
      </div>

      <div className="topbar-actions">
        {modeWarning !== undefined && (
          <span role="alert" data-testid="mode-warning" className="restore-warning">
            {modeWarning}
          </span>
        )}
        {restoreWarning && (
          <span role="alert" data-testid="restore-warning" className="restore-warning">
            本地数据已损坏, 已恢复为空画布
          </span>
        )}
        {sessionsWarning && (
          <span
            role="alert"
            data-testid="sessions-warning"
            className="restore-warning"
            title={sessionsWarning}
          >
            {sessionsWarning}
          </span>
        )}
        {view === 'feed' && (
          <button type="button" className="topbar-text-btn view-toggle" onClick={onBackToCanvas}>
            <GridIcon size={15} />
            打开画布
          </button>
        )}

        <div className="icon-group">
          <button
            type="button"
            className="icon-btn"
            disabled={!canUndo}
            title={withShortcutHint('撤销', ['mod', 'z'])}
            aria-label="撤销"
            onClick={onUndo}
          >
            <UndoIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!canRedo}
            title={withShortcutHint('重做', ['mod', 'shift', 'z'])}
            aria-label="重做"
            onClick={onRedo}
          >
            <RedoIcon size={15} />
          </button>
        </div>

        {view === 'canvas' && elementCount > 0 && (
          <button
            type="button"
            className={`topbar-text-btn attribution-lens-btn${attributionEnabled ? ' active' : ''}`}
            data-testid="attribution-toggle-btn"
            aria-pressed={attributionEnabled}
            title="按操作者归属染色与统计（我 / AI / 协作者）"
            aria-label="归属：按操作者归属染色与统计"
            onClick={onToggleAttribution}
          >
            归属
          </button>
        )}

        {narrowViewport ? null : (
          <div className="topbar-popover-wrap">
            <button
              type="button"
              className={`topbar-text-btn collab-btn state-${collabStatus.state}${collabMenuOpen ? ' active' : ''}`}
              data-testid="collab-menu-btn"
              onClick={onToggleCollabMenu}
            >
              <span className={`collab-dot state-${collabStatus.state}`} aria-hidden="true" />
              <ShareIcon size={14} />
              {collabButtonLabel}
            </button>
            {collabPopover}
          </div>
        )}

        {view === 'canvas' && (
          <button
            type="button"
            className={`icon-btn${!rightCollapsed ? ' active' : ''}`}
            data-testid="toggle-right-workbench-btn"
            title={rightCollapsed ? `展开${DRAWER_LABEL}` : `收起${DRAWER_LABEL}`}
            aria-label={rightCollapsed ? `展开${DRAWER_LABEL}` : `收起${DRAWER_LABEL}`}
            aria-pressed={!rightCollapsed}
            onClick={onToggleRightDrawer}
          >
            <PanelRightIcon size={15} />
          </button>
        )}

        <button
          ref={commandPaletteBtnRef}
          type="button"
          className="icon-btn"
          data-testid="command-palette-btn"
          title={withShortcutHint('全局命令面板', ['mod', 'k'])}
          aria-label="全局命令面板"
          onClick={onOpenCommandPalette}
        >
          <SearchIcon size={15} />
        </button>

        <div className="topbar-popover-wrap">
          <button
            ref={canvasMoreBtnRef}
            type="button"
            className={`icon-btn${canvasMoreOpen || detachedPopoverOpen ? ' active' : ''}`}
            data-testid="canvas-more-btn"
            title="更多画布操作"
            aria-label="更多画布操作"
            aria-haspopup="menu"
            aria-expanded={canvasMoreOpen}
            onClick={onToggleCanvasMore}
          >
            <MoreHorizontalIcon size={15} />
          </button>
          {canvasMoreOpen && (
            <div
              className="topbar-popover canvas-more-popover has-collapsed-actions"
              role="menu"
              aria-label="更多画布操作"
              data-testid="canvas-more-popover"
            >
              {narrowViewport && (
                <button
                  type="button"
                  role="menuitem"
                  className="canvas-more-action-item"
                  data-testid="canvas-more-collab-item"
                  onClick={onOpenCollabFromMore}
                >
                  <strong>协作</strong>
                  <span className="canvas-more-action-hint">{collabMenuHint}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="canvas-more-action-item"
                data-testid="canvas-more-export-item"
                onClick={onOpenExportFromMore}
              >
                <strong>导出</strong>
                <span className="canvas-more-action-hint">SVG / PNG / JSON</span>
              </button>
              {onOpenMermaidFromMore !== undefined && (
                <button
                  type="button"
                  role="menuitem"
                  className="canvas-more-action-item"
                  data-testid="canvas-more-mermaid-item"
                  onClick={onOpenMermaidFromMore}
                >
                  <strong>Mermaid 双向转换</strong>
                  <span className="canvas-more-action-hint">代码 ↔ 架构图 (.mmd)</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="canvas-more-action-item"
                data-testid="canvas-more-theme-item"
                onClick={onOpenThemeFromMore}
              >
                <strong>主题与外观</strong>
                <span className="canvas-more-action-hint">{activePreset.name}</span>
              </button>
              {view === 'canvas' && (
                <button
                  type="button"
                  role="menuitem"
                  className="canvas-more-action-item"
                  data-testid="canvas-more-zen-item"
                  onClick={onTriggerZenFromMore}
                >
                  <strong>专注</strong>
                  <span className="canvas-more-action-hint">
                    {formatShortcut(['mod', 'shift', 'f'])}
                  </span>
                </button>
              )}
              <div className="canvas-more-divider" role="separator" />
              {view === 'canvas' && (
                <button
                  type="button"
                  role="menuitem"
                  className="popover-action-item"
                  data-testid="open-feed-view-menu-item"
                  onClick={onOpenFeedFromMore}
                >
                  <strong>{AI_COLLAB_LABEL}</strong>
                  <span>切至全屏对话视图，完整查看对话内容与工具执行过程</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className="popover-action-item is-danger"
                data-testid="close-canvas-menu-item"
                onClick={onCloseCanvasFromMore}
              >
                <strong>删除当前画布</strong>
                <span data-testid="close-canvas-menu-item-description">
                  {closeCanvasDescription}
                </span>
              </button>
            </div>
          )}
          {exportPopover}
          {narrowViewport && collabPopover}
          {themePickerOpen && (
            <ThemePickerPopover
              themeMode={themeMode}
              onThemeModeChange={onThemeModeChange}
              activePresetId={activePreset.id}
              onSelectPreset={onSelectPreset}
            />
          )}
        </div>

        <button
          ref={shortcutsHelpBtnRef}
          type="button"
          className="icon-btn"
          data-testid="shortcuts-help-btn"
          title={withShortcutHint('查看键盘快捷键', ['?'])}
          aria-label="查看键盘快捷键"
          aria-haspopup="dialog"
          onClick={onOpenShortcutsHelp}
        >
          <HelpIcon size={15} />
        </button>

        {collabStatus.mode === 'collab' && collabStatus.peers.length > 0 ? (
          <div className="peer-avatar-stack" title={`在线协作者 (${collabStatus.peers.length})`}>
            {collabStatus.peers.slice(0, 3).map((peer) => (
              <div
                key={peer.actorId}
                className="avatar peer-avatar"
                data-testid="peer-avatar"
                style={{ background: peer.color }}
                title={peer.name}
                tabIndex={0}
                onMouseEnter={() => onPeerHover(peer.actorId)}
                onMouseLeave={onPeerHoverEnd}
                onFocus={() => onPeerFocus(peer.actorId)}
                onBlur={onPeerBlur}
              >
                {peer.name.slice(-1)}
              </div>
            ))}
          </div>
        ) : (
          <div className="avatar" title={userName}>
            {userName.slice(0, 1).toUpperCase() || 'U'}
          </div>
        )}
      </div>
    </header>
  )
}
