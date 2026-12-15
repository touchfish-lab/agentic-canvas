/**
 * 原地改动回执胶囊与内联分组审阅面板（issue #193 / #235 / #238）：
 *
 * 每轮 Agent 执行完成后，在改动区域并集包围盒旁（或安全可视边缘带方向箭头）浮出：
 * 「AI 改了 N 处 · 审阅 · 撤回此轮 · 详情 ×」，不离开画布即可展开分组改动清单、
 * 悬停聚光定位元素、一键撤回此轮或跳转右侧执行记录详情。
 */

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  computeChangeReceiptPlacement,
  resolveChangeReceiptReviewItems,
  type CanvasBounds,
  type ChangeReceiptData,
  type ChangeReceiptItemKind,
  type ChangeReceiptReviewItem,
  type DeletedElementBox,
  type StageViewportBox,
} from './changeReceiptPlacement'
import '../styles/change-receipt.css'

export type {
  CanvasBounds,
  ChangeReceiptData,
  ChangeReceiptItemKind,
  ChangeReceiptReviewItem,
  DeletedElementBox,
  StageViewportBox,
}

export interface ChangeReceiptProps {
  readonly receipt: ChangeReceiptData
  /** 改动区域投影到工作台舞台（.workspace-body）内的矩形；缺失时回退顶部居中 */
  readonly anchorRect?: StageViewportBox | null
  /** 舞台宽高（用于判定视口外贴边与方向箭头） */
  readonly stageSize?: { readonly width: number; readonly height: number } | null
  /** 抽屉展开时右侧被遮挡宽度（px） */
  readonly drawerInset?: number
  /** 底部停靠栏避让净空（px）；缺失时使用安全默认值 192 */
  readonly bottomClearance?: number
  /** 一键撤回此轮 */
  readonly onRevert: (episode: string) => void
  /** 点击「详情」展开右侧抽屉并滚动定位到该轮 */
  readonly onOpenDetails: (episode: string) => void
  /** 视口外时点击箭头或提示平移定位到改动区域 */
  readonly onPanToChanges?: () => void
  /** 悬停审阅条目时在画布上瞬态聚光对应元素（离开时传 null） */
  readonly onHoverItem?: (item: ChangeReceiptReviewItem | null) => void
  /** 点击审阅条目时选中并平滑居中对应元素（或平移至原位删除框） */
  readonly onSelectItem?: (item: ChangeReceiptReviewItem) => void
  /** 显式关闭原地改动回执 */
  readonly onDismiss?: () => void
}

const GROUP_META: ReadonlyArray<{
  readonly kind: ChangeReceiptItemKind
  readonly title: string
  readonly badgeLabel: string
}> = [
  { kind: 'created', title: '新增', badgeLabel: '新增' },
  { kind: 'updated', title: '修改', badgeLabel: '修改' },
  { kind: 'deleted', title: '删除', badgeLabel: '已删' },
]

export function ChangeReceipt({
  receipt,
  anchorRect,
  stageSize,
  drawerInset = 0,
  bottomClearance,
  onRevert,
  onOpenDetails,
  onPanToChanges,
  onHoverItem,
  onSelectItem,
  onDismiss,
}: ChangeReceiptProps) {
  const [reviewOpen, setReviewOpen] = useState(false)
  const [activeFilter, setActiveFilter] = useState<ChangeReceiptItemKind | null>(null)
  const [lastEpisode, setLastEpisode] = useState(receipt.episode)
  if (lastEpisode !== receipt.episode) {
    setLastEpisode(receipt.episode)
    setActiveFilter(null)
  }
  const reviewToggleRef = useRef<HTMLButtonElement>(null)
  const capsuleRef = useRef<HTMLDivElement>(null)
  const [bounds, setBounds] = useState<{
    width: number
    height: number
    top: number
    leftObstacle?: StageViewportBox
  }>({ width: 0, height: 0, top: 72 })
  useLayoutEffect(() => {
    const capsule = capsuleRef.current
    const body = capsule?.closest('.workspace-body') ?? capsule?.parentElement
    if (!capsule || !body) return
    const measure = () => {
      const bodyRect = body.getBoundingClientRect()
      const toolbar = body.querySelector<HTMLElement>('.selection-toolbar')
      const top = toolbar
        ? Math.max(72, Math.ceil(toolbar.getBoundingClientRect().bottom - bodyRect.top) + 10)
        : 72
      const floatingToolbar = body.querySelector<HTMLElement>('.floating-toolbar')
      const ftRect = floatingToolbar?.getBoundingClientRect()
      const leftObstacle: StageViewportBox | undefined =
        ftRect && ftRect.width > 0 && ftRect.height > 0
          ? {
              left: Math.round(ftRect.left - bodyRect.left),
              top: Math.round(ftRect.top - bodyRect.top),
              width: Math.ceil(ftRect.width),
              height: Math.ceil(ftRect.height),
            }
          : undefined
      const width = capsule.offsetWidth
      const height = capsule.offsetHeight
      setBounds((prev) =>
        prev.width === width &&
        prev.height === height &&
        prev.top === top &&
        prev.leftObstacle?.left === leftObstacle?.left &&
        prev.leftObstacle?.top === leftObstacle?.top &&
        prev.leftObstacle?.width === leftObstacle?.width &&
        prev.leftObstacle?.height === leftObstacle?.height
          ? prev
          : { width, height, top, ...(leftObstacle !== undefined ? { leftObstacle } : {}) },
      )
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    const observe = () => {
      resize?.disconnect()
      resize?.observe(capsule)
      const toolbar = body.querySelector('.selection-toolbar')
      if (toolbar) resize?.observe(toolbar)
      const floatingToolbar = body.querySelector('.floating-toolbar')
      if (floatingToolbar) resize?.observe(floatingToolbar)
      measure()
    }
    observe()
    const mutation = new MutationObserver((changes) => {
      if (
        changes.some(
          (change) =>
            change.target instanceof Element &&
            (change.target.matches('.canvas-stage,.selection-toolbar-wrap') ||
              Array.from([...change.addedNodes, ...change.removedNodes]).some(
                (node) => node instanceof Element && node.matches('.selection-toolbar-wrap'),
              )),
        )
      )
        observe()
    })
    mutation.observe(body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style'],
    })
    return () => {
      resize?.disconnect()
      mutation.disconnect()
    }
  }, [receipt, drawerInset])
  const count = receipt.affectedIds.length
  const placement = computeChangeReceiptPlacement(anchorRect, stageSize, drawerInset, {
    ...(bottomClearance !== undefined ? { bottomClearance } : {}),
    topClearance: bounds.top,
    ...(bounds.width ? { estimatedWidth: bounds.width, estimatedHeight: bounds.height } : {}),
    ...(bounds.leftObstacle !== undefined ? { leftObstacle: bounds.leftObstacle } : {}),
  })

  const reviewItems = useMemo(() => resolveChangeReceiptReviewItems(receipt), [receipt])
  const groupedItems = useMemo(
    () =>
      GROUP_META.map((group) => ({
        ...group,
        items: reviewItems.filter((item) => item.kind === group.kind),
      })).filter((group) => group.items.length > 0),
    [reviewItems],
  )

  const handleToggleReview = () => {
    const nextOpen = !reviewOpen
    setReviewOpen(nextOpen)
    if (!nextOpen) {
      setActiveFilter(null)
      onHoverItem?.(null)
    }
  }

  const visibleGroups =
    activeFilter === null
      ? groupedItems
      : groupedItems.filter((group) => group.kind === activeFilter)

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!reviewOpen || event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    setReviewOpen(false)
    onHoverItem?.(null)
    reviewToggleRef.current?.focus()
  }

  return (
    <div
      className={[
        'change-receipt',
        placement.offscreen ? 'is-offscreen' : '',
        reviewOpen ? 'is-review-open' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={capsuleRef}
      data-testid="change-receipt"
      data-episode={receipt.episode}
      data-count={count}
      data-offscreen={placement.offscreen ? 'true' : 'false'}
      data-review-open={reviewOpen ? 'true' : 'false'}
      role="status"
      aria-live="polite"
      style={{ ...placement.style, maxWidth: `calc(100% - ${drawerInset + 32}px)` }}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="change-receipt-bar">
        <span className="change-receipt-dot" aria-hidden="true" />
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
          ref={reviewToggleRef}
          type="button"
          className={`change-receipt-action is-review${reviewOpen ? ' is-active' : ''}`}
          data-testid="change-receipt-review-toggle"
          aria-expanded={reviewOpen}
          title="在画布原地展开或收起分组改动清单"
          onClick={handleToggleReview}
        >
          <span>审阅</span>
          <span className="change-receipt-chevron" aria-hidden="true">
            {reviewOpen ? '▴' : '▾'}
          </span>
        </button>
        <span className="change-receipt-sep" aria-hidden="true">
          ·
        </span>
        <button
          type="button"
          className="change-receipt-action is-revert"
          data-testid="change-receipt-revert"
          onClick={() => {
            onHoverItem?.(null)
            onRevert(receipt.episode)
          }}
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
        {onDismiss !== undefined ? (
          <button
            type="button"
            className="change-receipt-dismiss"
            data-testid="change-receipt-dismiss"
            aria-label="收起改动回执"
            title="收起改动回执"
            onClick={() => {
              onHoverItem?.(null)
              onDismiss()
            }}
          >
            ×
          </button>
        ) : null}
      </div>

      {reviewOpen ? (
        <div
          className={[
            'change-receipt-review-panel',
            placement.dropUp ? 'is-drop-up' : 'is-drop-down',
            placement.alignEnd ? 'is-align-end' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          data-testid="change-receipt-review-panel"
          role="region"
          aria-label="本轮改动审阅清单"
          onMouseLeave={() => onHoverItem?.(null)}
        >
          <div className="change-receipt-review-header">
            <div className="change-receipt-stat-pills" role="group" aria-label="按改动类型筛选">
              {groupedItems.map((group) => {
                const selected = activeFilter === group.kind
                return (
                  <button
                    key={group.kind}
                    type="button"
                    className={`change-receipt-stat-pill is-${group.kind}${selected ? ' is-selected' : ''}${activeFilter !== null && !selected ? ' is-muted' : ''}`}
                    data-testid={`change-receipt-stat-${group.kind}`}
                    aria-pressed={selected}
                    title={selected ? `取消筛选「${group.title}」` : `仅查看「${group.title}」`}
                    onClick={() =>
                      setActiveFilter((current) => (current === group.kind ? null : group.kind))
                    }
                  >
                    {group.title} {group.items.length}
                  </button>
                )
              })}
            </div>
            <span className="change-receipt-review-hint">悬停聚光 · 点击定位</span>
          </div>

          <div className="change-receipt-review-list">
            {visibleGroups.map((group) => (
              <div
                key={group.kind}
                className="change-receipt-group"
                data-testid={`change-receipt-group-${group.kind}`}
              >
                <div className="change-receipt-group-title">
                  <span>{group.title}</span>
                  <span>{group.items.length} 项</span>
                </div>
                {group.items.map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    className={`change-receipt-item is-${item.kind}`}
                    data-testid="change-receipt-item"
                    data-kind={item.kind}
                    onMouseEnter={() => onHoverItem?.(item)}
                    onFocus={() => onHoverItem?.(item)}
                    onBlur={() => onHoverItem?.(null)}
                    onClick={() => onSelectItem?.(item)}
                  >
                    <span className={`change-receipt-item-badge is-${item.kind}`}>
                      {group.badgeLabel}
                    </span>
                    <span className="change-receipt-item-label">{item.label}</span>
                    <span className="change-receipt-item-locate">
                      {item.kind === 'deleted' ? '原位' : '定位'}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
