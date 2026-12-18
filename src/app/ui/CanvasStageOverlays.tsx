/**
 * 画布舞台内的轻量悬浮覆盖层组件集合：
 * - 批量删除保护确认卡 (DeleteGuardCard)
 * - 左上角视口缩放控制条 (ViewportZoomBar)
 * - 专注无界模式轻量 HUD (ZenModeHud)
 * - 画布右键快捷菜单 (CanvasContextMenu)
 * - 右上角元素归因图例与聚光筛选条 (AttributionLegend)
 * - 首次进入工作台的快捷键引导轻提示 (ShortcutsHintToast)
 */

import { useContext, useLayoutEffect, useRef, useState } from 'react'
import type { StageViewportBox } from './changeReceiptPlacement'
import { ComposerDraftContext } from '../../agent/panel/useComposerDraft'
import { formatDeletionCounts } from '../../agent/panel/deleteApproval'
import type { Point } from '../../shared/element'
import { ATTRIBUTION_PALETTE, type AttributionKind } from '../../canvas/attribution'
import { formatShortcut, withShortcutHint } from '../shortcutLabel'
import { READABLE_SCALE_PERCENT, isBelowReadableScale } from '../viewportLayout'
import { MinimizeIcon } from './icons'

export interface DeleteGuardCardProps {
  readonly reason?: string
  readonly nodesCount: number
  readonly connectorsCount: number
  readonly anchorRect: StageViewportBox | null
  readonly stageSize: { readonly width: number; readonly height: number } | null
  readonly drawerInset: number
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

export function DeleteGuardCard({
  reason,
  nodesCount,
  connectorsCount,
  anchorRect,
  stageSize,
  drawerInset,
  onConfirm,
  onCancel,
}: DeleteGuardCardProps) {
  const card = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const measure = () => {
      const width = el.offsetWidth
      const height = el.offsetHeight
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // 空间不足时在抽屉标签和正文之间给确认条留一行，不遮住发起本次操作的指令。
  const margin = 12
  const toolbar = 72
  const minActionsWidth = 148
  const freeWidth = (stageSize?.width ?? 0) - drawerInset
  const overDrawer = drawerInset > 0 && freeWidth < toolbar + minActionsWidth + margin
  const inset = overDrawer ? 0 : drawerInset
  const leftInset = overDrawer ? Math.max(toolbar, freeWidth + margin) : toolbar
  const maxWidth = `calc(100% - ${inset + leftInset + margin}px)`
  // 删除确认条跟随待删除区域，独立于底部停靠的改动回执。
  const left =
    !overDrawer && anchorRect && stageSize
      ? Math.max(
          leftInset,
          Math.min(
            anchorRect.left + (anchorRect.width - size.width) / 2,
            freeWidth - size.width - margin,
          ),
        )
      : `calc((100% - ${inset}px + ${leftInset - margin}px) / 2)`
  const above = anchorRect ? anchorRect.top - size.height - margin : toolbar
  const top = anchorRect && above < toolbar ? anchorRect.top + anchorRect.height + margin : above
  return (
    <div
      ref={card}
      className="delete-guard-card"
      data-over-drawer={overDrawer}
      data-testid="delete-guard"
      role="alertdialog"
      aria-label="批量删除保护确认"
      style={{
        left,
        transform: typeof left === 'string' ? 'translateX(-50%)' : undefined,
        maxWidth,
        top: overDrawer
          ? 'var(--hint-top, 72px)'
          : `clamp(var(--hint-top, 72px), ${top}px, calc(var(--guard-limit, 100%) - ${size.height}px))`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="delete-guard-label">
        {formatDeletionCounts({ nodesCount, connectorsCount })}
        {reason && <small style={{ display: 'block', overflowWrap: 'anywhere' }}>{reason}</small>}
      </span>
      <div className="delete-guard-actions">
        <button
          type="button"
          className="delete-guard-btn cancel"
          data-testid="delete-guard-cancel"
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="button"
          className="delete-guard-btn confirm"
          data-testid="delete-guard-confirm"
          onClick={onConfirm}
        >
          确认删除
        </button>
      </div>
    </div>
  )
}

export interface ViewportZoomBarProps {
  readonly effectiveScale: number
  readonly isFitActive: boolean
  readonly onZoomOut: () => void
  readonly onResetHundred: () => void
  readonly onZoomIn: () => void
  readonly onFitViewport: () => void
  readonly onRestoreReadableZoom: () => void
}

export function ViewportZoomBar({
  effectiveScale,
  isFitActive,
  onZoomOut,
  onResetHundred,
  onZoomIn,
  onFitViewport,
  onRestoreReadableZoom,
}: ViewportZoomBarProps) {
  return (
    <div className="zoom-pill viewport-bar" data-testid="viewport-bar">
      <div className="viewport-bar-row">
        <button
          type="button"
          className="viewport-btn"
          data-testid="zoom-out-btn"
          aria-label="缩小画布"
          title={withShortcutHint('缩小', ['mod', 'wheel'])}
          onClick={onZoomOut}
        >
          −
        </button>
        <button
          type="button"
          className="viewport-btn viewport-scale-readout"
          data-testid="zoom-reset-btn"
          aria-label="重置为 100%"
          title="点击重置为 100% 原始比例"
          onClick={onResetHundred}
        >
          {Math.round(effectiveScale * 100)}%
        </button>
        <button
          type="button"
          className="viewport-btn"
          data-testid="zoom-in-btn"
          aria-label="放大画布"
          title={withShortcutHint('放大', ['mod', 'wheel'])}
          onClick={onZoomIn}
        >
          +
        </button>
        <span className="viewport-divider" aria-hidden="true" />
        <button
          type="button"
          className={`viewport-btn viewport-text-btn${isFitActive ? ' active' : ''}`}
          data-testid="zoom-fit-btn"
          title="缩放至完整显示画布与全部元素并居中"
          onClick={onFitViewport}
        >
          适应
        </button>
      </div>
      {isBelowReadableScale(effectiveScale) && (
        <button
          type="button"
          className="viewport-btn viewport-restore-btn"
          data-testid="zoom-restore-readable-btn"
          title={`画布当前缩放低于 ${READABLE_SCALE_PERCENT}%，文字可能看不清；点击恢复到可读的缩放比例`}
          onClick={onRestoreReadableZoom}
        >
          恢复可读缩放
        </button>
      )}
    </div>
  )
}

export interface ZenModeHudProps {
  readonly title: string
  readonly elementCount: number
  readonly onOpenAgent: () => void
  readonly onExitZen: () => void
}

export function ZenModeHud({ title, elementCount, onOpenAgent, onExitZen }: ZenModeHudProps) {
  return (
    <div className="zen-hud" data-testid="zen-hud">
      <span className="zen-hud-title">{title}</span>
      <span className="zen-hud-count">{elementCount} 元素</span>
      <button
        type="button"
        className="zen-hud-btn"
        data-testid="zen-open-agent-btn"
        onClick={onOpenAgent}
      >
        展开 AI
      </button>
      <button
        type="button"
        className="zen-hud-btn is-primary"
        data-testid="exit-zen-mode-btn"
        onClick={onExitZen}
      >
        <MinimizeIcon size={13} />
        退出专注
      </button>
    </div>
  )
}

export interface CanvasContextMenuProps {
  readonly x: number
  readonly y: number
  readonly targetElementId: string | null
  readonly canEditTargetText: boolean
  readonly canvasPoint: Point
  readonly onEditText: (id: string) => void
  readonly onDuplicateTarget: (id: string) => void
  readonly optimizeDisabled?: boolean
  readonly onOptimizeWithAi: () => void
  readonly onViewAudit: (id: string) => void
  readonly onDeleteTarget: (id: string) => void
  readonly onCreateTextAt: (pt: Point) => void
  readonly onCreateRectAt: (pt: Point) => void
  readonly onFitViewport: () => void
  readonly onResetHundred: () => void
}

export function CanvasContextMenu({
  x,
  y,
  targetElementId,
  canEditTargetText,
  canvasPoint,
  onEditText,
  onDuplicateTarget,
  optimizeDisabled,
  onOptimizeWithAi,
  onViewAudit,
  onDeleteTarget,
  onCreateTextAt,
  onCreateRectAt,
  onFitViewport,
  onResetHundred,
}: CanvasContextMenuProps) {
  const attachment = useContext(ComposerDraftContext)?.textAttachment
  return (
    <div
      className="canvas-context-menu"
      role="menu"
      aria-label="画布快捷菜单"
      data-testid="canvas-context-menu"
      style={{ left: x, top: y }}
    >
      {targetElementId !== null ? (
        <>
          {canEditTargetText && (
            <button
              type="button"
              role="menuitem"
              className="canvas-context-item"
              onClick={() => onEditText(targetElementId)}
            >
              编辑文字
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={() => onDuplicateTarget(targetElementId)}
          >
            <span>复制一份</span>
            <kbd>{formatShortcut(['mod', 'd'])}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            data-testid="canvas-context-optimize"
            disabled={optimizeDisabled || attachment?.reading}
            title={attachment?.file ? '本次优化将附带 ' + attachment.file.name : undefined}
            onClick={onOptimizeWithAi}
          >
            交由 AI 优化
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={() => onViewAudit(targetElementId)}
          >
            查看轨迹
          </button>
          <div className="canvas-context-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item is-danger"
            onClick={() => onDeleteTarget(targetElementId)}
          >
            <span>删除</span>
            <kbd>Del</kbd>
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={() => onCreateTextAt(canvasPoint)}
          >
            在此处添加文本
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={() => onCreateRectAt(canvasPoint)}
          >
            在此处添加矩形
          </button>
          <div className="canvas-context-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={onFitViewport}
          >
            <span>适应画布</span>
            <kbd>Shift+1</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-context-item"
            onClick={onResetHundred}
          >
            <span>重置为 100%</span>
            <kbd>{formatShortcut(['mod', '0'])}</kbd>
          </button>
        </>
      )}
    </div>
  )
}

export interface AttributionLegendProps {
  readonly counts: Readonly<Record<AttributionKind, number>>
  readonly isStandaloneCollab: boolean
  readonly activeFilter: AttributionKind | null
  readonly onToggleFilter: (kind: AttributionKind) => void
}

export function AttributionLegend({
  counts,
  isStandaloneCollab,
  activeFilter,
  onToggleFilter,
}: AttributionLegendProps) {
  return (
    <div className="attribution-legend" data-testid="attribution-legend">
      {(['user', 'agent', 'remote'] as const).map((kind) => {
        const count = counts[kind]
        if (kind === 'remote' && count === 0 && isStandaloneCollab) {
          return null
        }
        const palette = ATTRIBUTION_PALETTE[kind]
        const isFiltered = activeFilter === kind
        return (
          <button
            key={kind}
            type="button"
            className={`attribution-chip${isFiltered ? ' active' : ''}`}
            data-testid={`attribution-filter-${kind}`}
            aria-pressed={isFiltered}
            title={`点击聚焦筛选「${palette.fullLabel}」创建或修改的元素`}
            onClick={() => onToggleFilter(kind)}
          >
            <span
              className="attribution-chip-dot"
              style={{ background: palette.accent }}
              aria-hidden="true"
            />
            <span>{palette.shortLabel}</span>
            <strong>{count}</strong>
          </button>
        )
      })}
    </div>
  )
}

export interface ShortcutsHintToastProps {
  readonly onOpenHelp: () => void
  readonly onDismiss: () => void
}

export function ShortcutsHintToast({ onOpenHelp, onDismiss }: ShortcutsHintToastProps) {
  return (
    <div
      className="shortcuts-hint-toast"
      role="status"
      data-testid="shortcuts-hint-toast"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span>
        按 <kbd className="shortcut-key">{formatShortcut(['?'])}</kbd>
        或点击右上角「?」查看全部快捷键
      </span>
      <button
        type="button"
        className="shortcuts-hint-open"
        data-testid="shortcuts-hint-open"
        onClick={onOpenHelp}
      >
        查看快捷键
      </button>
      <button
        type="button"
        className="shortcuts-hint-close"
        aria-label="关闭快捷键提示"
        data-testid="shortcuts-hint-close"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  )
}
