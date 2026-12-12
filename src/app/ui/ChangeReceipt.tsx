/**
 * 原地改动回执胶囊（issue #193）：
 *
 * 每轮 Agent 执行完成后，在改动区域并集包围盒旁（或视口边缘带方向箭头）浮出：
 * 「AI 改了 N 处 · 撤回此轮 · 详情」，不离开画布即可确认改动并一键撤回或定位详情。
 */

import {
  computeChangeReceiptPlacement,
  type CanvasBounds,
  type ChangeReceiptData,
  type DeletedElementBox,
  type StageViewportBox,
} from './changeReceiptPlacement'

export type { CanvasBounds, ChangeReceiptData, DeletedElementBox, StageViewportBox }

export interface ChangeReceiptProps {
  readonly receipt: ChangeReceiptData
  /** 改动区域投影到工作台舞台（.workspace-body）内的矩形；缺失时回退顶部居中 */
  readonly anchorRect?: StageViewportBox | null
  /** 舞台宽高（用于判定视口外贴边与方向箭头） */
  readonly stageSize?: { readonly width: number; readonly height: number } | null
  /** 抽屉展开时右侧被遮挡宽度（px） */
  readonly drawerInset?: number
  /** 一键撤回此轮 */
  readonly onRevert: (episode: string) => void
  /** 点击「详情」展开右侧抽屉并滚动定位到该轮 */
  readonly onOpenDetails: (episode: string) => void
  /** 视口外时点击箭头或提示平移定位到改动区域 */
  readonly onPanToChanges?: () => void
}

export function ChangeReceipt({
  receipt,
  anchorRect,
  stageSize,
  drawerInset = 0,
  onRevert,
  onOpenDetails,
  onPanToChanges,
}: ChangeReceiptProps) {
  const count = receipt.affectedIds.length
  const placement = computeChangeReceiptPlacement(anchorRect, stageSize, drawerInset)

  return (
    <div
      className={`change-receipt${placement.offscreen ? ' is-offscreen' : ''}`}
      data-testid="change-receipt"
      data-episode={receipt.episode}
      data-count={count}
      data-offscreen={placement.offscreen ? 'true' : 'false'}
      role="status"
      aria-live="polite"
      style={placement.style}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {placement.offscreen && placement.arrow !== null ? (
        <button
          type="button"
          className="change-receipt-pan-btn"
          data-testid="change-receipt-pan"
          title="点击平移到本轮改动区域"
          onClick={() => onPanToChanges?.()}
        >
          <span className="change-receipt-arrow" aria-hidden="true">
            {placement.arrow}
          </span>
          <span>AI 改了 {count} 处</span>
        </button>
      ) : (
        <span className="change-receipt-summary">AI 改了 {count} 处</span>
      )}
      <span className="change-receipt-sep" aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        className="change-receipt-action is-revert"
        data-testid="change-receipt-revert"
        onClick={() => onRevert(receipt.episode)}
      >
        撤回此轮
      </button>
      <span className="change-receipt-sep" aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        className="change-receipt-action"
        data-testid="change-receipt-details"
        onClick={() => onOpenDetails(receipt.episode)}
      >
        详情
      </button>
    </div>
  )
}
