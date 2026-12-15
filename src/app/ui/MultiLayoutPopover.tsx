/**
 * 多选智能排版弹出面板（issue #238）：
 *
 * 一站式聚合：
 * - 六向边缘/中轴对齐（左 / 水平居中 / 右 / 顶 / 垂直居中 / 底）
 * - 横向 / 纵向等距分布（>= 3 个节点可用）
 * - 尺寸统一（统一等宽 / 统一等高 / 统一尺寸）
 * - 一键智能整理（横向成行 / 纵向成列 / 紧凑网格）
 */

import type { FlowArrangeDirection } from '../../canvas/layout/dagArrange'
import type { MultiAlignMode, SizeMatchMode, TidyArrangeMode } from './layoutHelpers'
import '../styles/smart-arrange.css'

export interface MultiLayoutPopoverProps {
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
  nodeCount,
  onAlign,
  onMatchSize,
  onTidyArrange,
  onFlowArrange,
  flowAvailable = false,
}: MultiLayoutPopoverProps) {
  const canDistribute = nodeCount >= 3

  return (
    <div
      className="selbar-layout-popover"
      data-testid="selection-layout-popover"
      role="dialog"
      aria-label="多选智能排版面板"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="selbar-layout-section">
        <div className="selbar-layout-section-head">
          <span>六向对齐</span>
          <span className="selbar-layout-hint">{nodeCount} 个节点</span>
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
    </div>
  )
}
