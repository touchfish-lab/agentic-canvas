/**
 * 多选智能排版弹出面板（issue #238）：
 *
 * 一站式聚合：
 * - 六向边缘/中轴对齐（左 / 水平居中 / 右 / 顶 / 垂直居中 / 底）
 * - 横向 / 纵向等距分布（>= 3 个节点可用）
 * - 尺寸统一（统一等宽 / 统一等高 / 统一尺寸）
 * - 一键智能整理（横向成行 / 纵向成列 / 紧凑网格）
 */

import { useLayoutEffect, useRef } from 'react'
import type { FlowArrangeDirection } from '../../canvas/layout/dagArrange'
import type { MultiAlignMode, SizeMatchMode, TidyArrangeMode } from './layoutHelpers'
import '../styles/smart-arrange.css'

export interface MultiLayoutPopoverProps {
  /** 工具条尺寸变化后重新计算面板避让位置。 */
  readonly fitNonce?: number
  readonly total?: number
  readonly onClose?: () => void
  readonly nodeCount: number
  readonly onAlign: (mode: MultiAlignMode) => void
  readonly onMatchSize: (mode: SizeMatchMode) => void
  readonly onTidyArrange: (mode: TidyArrangeMode) => void
  /** 按选区内连线做分层排版；不传则不展示流向分组 */
  readonly onFlowArrange?: (direction: FlowArrangeDirection) => void
  /** 选区内是否有可用连线。没有时两个流向按钮禁用 */
  readonly flowAvailable?: boolean
}

export function MultiLayoutPopover({
  fitNonce,
  total,
  onClose,
  nodeCount,
  onAlign,
  onMatchSize,
  onTidyArrange,
  onFlowArrange,
  flowAvailable = false,
}: MultiLayoutPopoverProps) {
  const canDistribute = nodeCount >= 3
  const panelRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const panel = panelRef.current
    const wrap = panel?.parentElement
    const stage = wrap?.parentElement
    if (!panel || !wrap || !stage) return
    // 工具条在扣除抽屉后的区域居中。按打开时的选框计算两侧遮挡，连续排版时保持位置。
    const bar = wrap.getBoundingClientRect()
    const left = stage.getBoundingClientRect().left + 12
    const available = bar.left + bar.right - 2 * left
    if (available <= 0) return
    panel.style.maxWidth = `${available}px`
    const width = panel.offsetWidth
    const right = left + available - width
    const top = bar.bottom + 6
    const bottom = top + panel.offsetHeight
    const boxes = Array.from(stage.querySelectorAll('[data-role="selection-overlay"]'), (node) =>
      node.getBoundingClientRect(),
    )
    const covered = (x: number) =>
      boxes.reduce((sum, box) => {
        const dx = Math.min(x + width, box.right) - Math.max(x, box.left)
        const dy = Math.min(bottom, box.bottom) - Math.max(top, box.top)
        return sum + Math.max(0, dx) * Math.max(0, dy)
      }, 0)
    panel.style.left = `${(covered(left) < covered(right) ? left : right) - bar.left}px`
  }, [fitNonce])

  return (
    <div
      ref={panelRef}
      className="selbar-layout-popover"
      onClick={(event) => {
        if (!event.shiftKey && (event.target as Element).closest('button')) onClose?.()
      }}
      data-testid="selection-layout-popover"
      role="dialog"
      aria-label="多选智能排版面板"
      title={
        total && total > nodeCount
          ? '选区含连线或标题，排成单行可能改变分支结构，建议按流向整理'
          : undefined
      }
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="selbar-layout-section">
        <div className="selbar-layout-section-head">
          <span>六向对齐</span>
          <span className="selbar-layout-hint">
            {nodeCount} 个节点
            {total !== undefined && total !== nodeCount ? ` / 共 ${total} 项` : ''}
          </span>
        </div>
        <div className="selbar-layout-grid-3">
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-left"
            onClick={() => onAlign('left')}
          >
            左对齐
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-center-x"
            onClick={() => onAlign('center-x')}
          >
            水平居中
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-right"
            onClick={() => onAlign('right')}
          >
            右对齐
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-top"
            onClick={() => onAlign('top')}
          >
            顶对齐
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-center-y"
            onClick={() => onAlign('center-y')}
          >
            垂直居中
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-align-bottom"
            onClick={() => onAlign('bottom')}
          >
            底对齐
          </button>
        </div>
      </div>

      <div className="selbar-layout-section">
        <div className="selbar-layout-section-head">
          <span>等距分布</span>
          {!canDistribute && <span className="selbar-layout-hint">需选 3 个及以上</span>}
        </div>
        <div className="selbar-layout-grid-2">
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-dist-x"
            disabled={!canDistribute}
            onClick={() => onAlign('dist-x')}
          >
            横向等距
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-dist-y"
            disabled={!canDistribute}
            onClick={() => onAlign('dist-y')}
          >
            纵向等距
          </button>
        </div>
      </div>

      <div className="selbar-layout-section">
        <div className="selbar-layout-section-head">
          <span>尺寸统一</span>
          <span className="selbar-layout-hint">对齐最大包络</span>
        </div>
        <div className="selbar-layout-grid-3">
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-match-width"
            onClick={() => onMatchSize('match-width')}
          >
            统一等宽
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-match-height"
            onClick={() => onMatchSize('match-height')}
          >
            统一等高
          </button>
          <button
            type="button"
            className="selbar-layout-action"
            data-testid="layout-match-size"
            onClick={() => onMatchSize('match-size')}
          >
            统一尺寸
          </button>
        </div>
      </div>

      <div className="selbar-layout-section">
        <div className="selbar-layout-section-head">
          <span>一键智能整理</span>
          <span className="selbar-layout-hint">自动消重与对齐</span>
        </div>
        <div className="selbar-layout-grid-3">
          <button
            type="button"
            className="selbar-layout-action is-highlight"
            data-testid="layout-tidy-row"
            onClick={() => onTidyArrange('tidy-row')}
          >
            横向成行
          </button>
          <button
            type="button"
            className="selbar-layout-action is-highlight"
            data-testid="layout-tidy-column"
            onClick={() => onTidyArrange('tidy-column')}
          >
            纵向成列
          </button>
          <button
            type="button"
            className="selbar-layout-action is-highlight"
            data-testid="layout-tidy-grid"
            onClick={() => onTidyArrange('tidy-grid')}
          >
            紧凑网格
          </button>
        </div>
      </div>

      {onFlowArrange !== undefined && (
        <div className="selbar-layout-section">
          <div className="selbar-layout-section-head">
            <span>流向排版</span>
            <span className="selbar-layout-hint">
              {flowAvailable ? '按连线分层' : '选区内需要有连线'}
            </span>
          </div>
          <div className="selbar-layout-grid-2">
            <button
              type="button"
              className="selbar-layout-action is-highlight"
              data-testid="layout-flow-lr"
              disabled={!flowAvailable}
              title={flowAvailable ? '按连线从左到右分层' : '选区内需要有连线'}
              onClick={() => onFlowArrange('LR')}
            >
              横向流向
            </button>
            <button
              type="button"
              className="selbar-layout-action is-highlight"
              data-testid="layout-flow-tb"
              disabled={!flowAvailable}
              title={flowAvailable ? '按连线从上到下分层' : '选区内需要有连线'}
              onClick={() => onFlowArrange('TB')}
            >
              纵向流向
            </button>
          </div>
        </div>
      )}
      <span className="selbar-layout-hint">按住 Shift 点击可连续排版不收起</span>
    </div>
  )
}
