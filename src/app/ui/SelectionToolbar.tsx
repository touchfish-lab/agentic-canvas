/**
 * 选中元素上下文浮动工具条:快速换色、多选排布、复制、删除、溯源日志与「聚焦统一指令栏」入口。
 * 宽度不足时不压缩文字,而是按优先级把动作收进「更多」弹层(见 selectionToolbarLayout.ts):
 * 先收色板,再收排布 / 复制 / 操作日志;计数、删除与 AI 按钮始终内联。
 * 独立的就地 AI 微调气泡已于 issue #192 合并入底部统一画布指令栏。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { CANVAS_COLOR_PRESETS, type CanvasColorPreset } from '../../canvas/renderer/theme'
import {
  computeConnectorAnchorUpdates,
  computeFlowLayoutUpdates,
  type FlowArrangeDirection,
} from '../../canvas/layout/dagArrange'
import type { CanvasElement, ConnectorElement } from '../../shared/element'
import { ConnectorToolbarSection } from './ConnectorToolbarSection'
import { CopyIcon, HistoryIcon, MoreHorizontalIcon, SparklesIcon, TrashIcon } from './icons'
import { withShortcutHint } from '../shortcutLabel'
import {
  computeMultiAlignUpdates,
  layoutSelection,
  computeSizeMatchUpdates,
  computeTidyArrangeUpdates,
  type ElementPatchUpdate,
  type MultiAlignMode,
  type SizeMatchMode,
  type TidyArrangeMode,
} from './layoutHelpers'
import { MultiLayoutPopover } from './MultiLayoutPopover'
import {
  MAX_SELECTION_COLLAPSE_LEVEL,
  SELECTION_COLLAPSE,
  STAGE_TOP_ROW_SELECTOR,
  measureToolbarOverflowPx,
  measureTopRowOffset,
  resolveToolbarVisibility,
} from './selectionToolbarLayout'

export interface SelectionToolbarProps {
  readonly onAfterLayout?: () => void
  readonly visibleElements?: readonly CanvasElement[]
  readonly selectedElements: readonly CanvasElement[]
  readonly onUpdateElements: (updates: readonly ElementPatchUpdate[]) => void
  readonly onDuplicateSelected: () => void
  readonly onDeleteSelected: () => void
  readonly onViewHistory: (id: string) => void
  /** 点击 AI 按钮时聚焦底部统一画布指令栏（issue #192） */
  readonly onFocusCommandBar: () => void
  /** 一键反转选中连线方向 */
  readonly onReverseConnectors?: (connectors: readonly ConnectorElement[]) => void
  /** 打开单选连线行内文字标签编辑 */
  readonly onEditConnectorLabel?: (connectorId: string) => void
  /** 两端都落在当前选区内的连线，供流向分层排版使用 */
  readonly flowConnectors?: readonly ConnectorElement[]
}

/** 工具条与「更多」弹层共用的色板（前 6 个预设色） */
const SWATCH_PRESETS = CANVAS_COLOR_PRESETS.slice(0, 6)

const MORE_MENU_LABEL = '更多选中元素操作'

/** 「更多」弹层里的一个动作 */
interface OverflowMenuItem {
  readonly id: string
  readonly label: string
  readonly testId: string
  readonly title?: string
  readonly icon?: ReactNode
  readonly run: () => void
}

function SelectionToolbarContent({
  selectedElements,
  onAfterLayout,
  visibleElements = selectedElements,
  onUpdateElements,
  onDuplicateSelected,
  onDeleteSelected,
  onViewHistory,
  onFocusCommandBar,
  onReverseConnectors,
  onEditConnectorLabel,
  flowConnectors,
}: SelectionToolbarProps) {
  const [moreOpen, setMoreOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [collapseLevel, setCollapseLevel] = useState<number>(SELECTION_COLLAPSE.none)
  // 每次重新适配自增,让收纳等级已经是 0 时也能再实测一轮
  const [fitNonce, setFitNonce] = useState(0)
  // 为避开舞台顶行控件(缩放条 / 归因开关)而下移的距离;0 表示留在默认位置
  const [topRowOffset, setTopRowOffset] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const moreToggleRef = useRef<HTMLButtonElement>(null)
  const layoutToggleRef = useRef<HTMLButtonElement>(null)
  const shapeSelection = selectedElements.filter((el) => el.type === 'shape')
  const connectorSelection = selectedElements.filter(
    (el): el is ConnectorElement => el.type === 'connector',
  )
  const nodeSelection = layoutSelection(selectedElements)
  const firstId = selectedElements[0]!.id
  const visibility = resolveToolbarVisibility(collapseLevel)

  const applyColorPreset = (preset: CanvasColorPreset) => {
    onUpdateElements(
      shapeSelection.map((el) => ({
        elementId: el.id,
        patch: {
          style: {
            ...el.style,
            fill: preset.fill,
            stroke: preset.stroke,
            color: preset.color,
          },
        },
      })),
    )
  }

  // 即使当前已经对齐，也可能只有部分选区在视口内。空排版不写事务，照常检查视野。
  const commitLayout = (updates: readonly ElementPatchUpdate[]) => {
    if (updates.length > 0) onUpdateElements(updates)
    onAfterLayout?.()
  }
  const alignSelection = (mode: MultiAlignMode) => {
    commitLayout(computeMultiAlignUpdates(nodeSelection, mode))
  }
  const matchSelectionSize = (mode: SizeMatchMode) => {
    commitLayout(computeSizeMatchUpdates(nodeSelection, mode))
  }
  const tidySelection = (mode: TidyArrangeMode) => {
    commitLayout(computeTidyArrangeUpdates(selectedElements, mode, { visibleElements }))
  }

  const nodeIds = new Set(nodeSelection.map((element) => element.id))
  const flowAvailable = (flowConnectors ?? []).some(
    (connector) => nodeIds.has(connector.fromId) && nodeIds.has(connector.toId),
  )
  const flowArrange = (direction: FlowArrangeDirection) => {
    const fixed = selectedElements.filter((element) => !nodeIds.has(element.id))
    const nodeUpdates = computeFlowLayoutUpdates(
      nodeSelection,
      flowConnectors ?? [],
      direction,
      fixed,
    )
    const projected: Record<string, CanvasElement> = {}
    for (const element of nodeSelection) projected[element.id] = element
    for (const connector of flowConnectors ?? []) projected[connector.id] = connector
    for (const update of nodeUpdates) {
      const target = projected[update.elementId]
      if (target !== undefined) projected[update.elementId] = { ...target, ...update.patch }
    }
    const connectorUpdates = computeConnectorAnchorUpdates(projected, nodeIds, direction)
    commitLayout([...nodeUpdates, ...connectorUpdates])
  }

  // 从全部内联开始重新适配。在 ResizeObserver 回调里同步完成,中间状态不会画到屏幕上
  const refit = useCallback(() => {
    flushSync(() => {
      setCollapseLevel(SELECTION_COLLAPSE.none)
      setMoreOpen(false)
      setFitNonce((nonce) => nonce + 1)
    })
    // 首次尺寸回调可能晚于用户打开面板，只有排版入口被收纳时才随之关闭。
    if (layoutToggleRef.current === null) setLayoutOpen(false)
  }, [])

  const selectionKey = JSON.stringify(selectedElements.map((element) => element.id))
  const previousSelection = useRef(selectionKey)
  useLayoutEffect(() => {
    if (previousSelection.current === selectionKey) return
    previousSelection.current = selectionKey
    setMoreOpen(false)
    setLayoutOpen(false)
    setCollapseLevel(SELECTION_COLLAPSE.none)
    setFitNonce((n) => n + 1)
  }, [selectionKey])

  // 每次渲染后做两步实测(布局副作用里同步重渲染,不会闪现中间状态):
  // 1) 内容仍放不下就再收一级;2) 收纳定下来后看能否留在舞台顶行两块控件之间,放不下就整体下移
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    const wrap = wrapRef.current
    if (toolbar === null || wrap === null) return
    if (collapseLevel < MAX_SELECTION_COLLAPSE_LEVEL && measureToolbarOverflowPx(toolbar) > 0) {
      setCollapseLevel((level) => Math.min(level + 1, MAX_SELECTION_COLLAPSE_LEVEL))
      return
    }
    const nextOffset = measureTopRowOffset(wrap, toolbar, topRowOffset)
    if (nextOffset !== topRowOffset) setTopRowOffset(nextOffset)
  }, [collapseLevel, fitNonce, topRowOffset])

  // 画布舞台变宽 / 变窄(窗口缩放、右侧面板展开收起或拖拽)、工具条自身尺寸变化、
  // 或舞台顶行控件(缩放读数、归因开关)尺寸变化时重新适配
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const toolbar = toolbarRef.current
    const stage = wrapRef.current?.parentElement ?? null
    if (toolbar === null || stage === null) return
    let active = true
    const observer = new ResizeObserver(() => {
      if (active) refit()
    })
    observer.observe(stage)
    observer.observe(toolbar)
    const observeTopRow = () => {
      const elements = Array.from(stage.querySelectorAll<HTMLElement>(STAGE_TOP_ROW_SELECTOR))
      for (const element of elements) observer.observe(element)
      return elements
    }
    let tracked = observeTopRow()
    // 顶行控件会随场景挂载 / 卸载(如关闭归因开关后图例消失、进入专注模式出现浮岛):
    // 有变化时补上监听并重新适配,其它舞台子节点变化不触发
    const mutationObserver =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            if (!active) return
            const current = Array.from(stage.querySelectorAll<HTMLElement>(STAGE_TOP_ROW_SELECTOR))
            const unchanged =
              current.length === tracked.length &&
              current.every((element, index) => element === tracked[index])
            if (unchanged) return
            tracked = observeTopRow()
            refit()
          })
    mutationObserver?.observe(stage, { childList: true })
    // 浮层抽屉开合或拖拽调宽会更新 .workspace-body 的 --workbench-drawer-inset / data-drawer-open
    const workspaceBody = stage.closest<HTMLElement>('.workspace-body')
    let lastDrawerInset = workspaceBody?.style.getPropertyValue('--workbench-drawer-inset') ?? ''
    let lastDrawerOpen = workspaceBody?.getAttribute('data-drawer-open') ?? ''
    const drawerObserver =
      typeof MutationObserver === 'undefined' || workspaceBody === null
        ? null
        : new MutationObserver(() => {
            if (!active) return
            const nextInset = workspaceBody.style.getPropertyValue('--workbench-drawer-inset')
            const nextOpen = workspaceBody.getAttribute('data-drawer-open') ?? ''
            if (nextInset === lastDrawerInset && nextOpen === lastDrawerOpen) return
            lastDrawerInset = nextInset
            lastDrawerOpen = nextOpen
            refit()
          })
    if (drawerObserver !== null && workspaceBody !== null) {
      drawerObserver.observe(workspaceBody, {
        attributes: true,
        attributeFilter: ['style', 'data-drawer-open'],
      })
    }
    return () => {
      active = false
      observer.disconnect()
      mutationObserver?.disconnect()
      drawerObserver?.disconnect()
    }
  }, [refit])

  // 点击工具条与弹层之外的位置时收起「更多」与「排版」浮层
  useEffect(() => {
    if (!moreOpen && !layoutOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.selection-toolbar-wrap')) return
      setMoreOpen(false)
      setLayoutOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [layoutOpen, moreOpen])

  // 焦点只落在工具条内的控件上,这些控件本来就在屏幕内,所以一律不滚动祖先容器
  // (画布舞台是可被程序滚动的裁切容器,跟随焦点的默认滚动会把整条工具条顶出可见区)
  const focusWithoutScroll = (element: HTMLElement | null | undefined) => {
    element?.focus({ preventScroll: true })
  }

  // 焦点落到菜单项上后,只让弹层自身滚动到该项
  const revealMenuItem = (item: HTMLButtonElement, menu: HTMLElement) => {
    const itemRect = item.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    if (itemRect.top < menuRect.top) menu.scrollTop -= menuRect.top - itemRect.top
    else if (itemRect.bottom > menuRect.bottom) menu.scrollTop += itemRect.bottom - menuRect.bottom
  }

  const focusMoreItem = (index: number) => {
    const wrap = wrapRef.current
    const items = wrap?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    const menu = wrap?.querySelector<HTMLElement>('[data-testid="selection-more-popover"]')
    if (items === undefined || items === null || items.length === 0 || menu === null) return
    const item = items[(index + items.length) % items.length]
    focusWithoutScroll(item)
    if (item !== undefined && menu !== undefined) revealMenuItem(item, menu)
  }

  const runOverflowAction = (run: () => void) => {
    setMoreOpen(false)
    // 菜单项随弹层一起卸载,把焦点还给「更多」入口
    focusWithoutScroll(moreToggleRef.current)
    run()
  }

  // Esc 只收起打开的浮层并把焦点归还对应入口;不冒泡,避免画布把 Esc 当成清空选中
  const handleWrapKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || (!moreOpen && !layoutOpen)) return
    event.stopPropagation()
    if (layoutOpen) {
      setLayoutOpen(false)
      focusWithoutScroll(layoutToggleRef.current)
      return
    }
    setMoreOpen(false)
    focusWithoutScroll(moreToggleRef.current)
  }

  // 方向键 / Home / End 在菜单内移动焦点;不冒泡,避免画布把方向键当成移动选中元素
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = event.currentTarget
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    if (items.length === 0) return
    const currentIndex = items.findIndex((item) => item === document.activeElement)
    let nextIndex: number | null = null
    if (event.key === 'ArrowDown')
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
    else if (event.key === 'ArrowUp')
      nextIndex =
        currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = items.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    event.stopPropagation()
    const nextItem = items[nextIndex]
    focusWithoutScroll(nextItem)
    if (nextItem !== undefined) revealMenuItem(nextItem, menu)
  }

  const handleMoreToggleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!moreOpen || event.key !== 'ArrowDown') return
    event.preventDefault()
    event.stopPropagation()
    focusMoreItem(0)
  }

  const moreItems: OverflowMenuItem[] = []
  if (!visibility.swatchesInline && shapeSelection.length > 0) {
    for (const preset of SWATCH_PRESETS) {
      moreItems.push({
        id: `color-${preset.id}`,
        label: `填充 ${preset.label}`,
        testId: `selection-more-item-color-${preset.id}`,
        icon: (
          <span
            className="selbar-more-swatch"
            style={{ background: preset.fill, borderColor: preset.stroke }}
          />
        ),
        run: () => applyColorPreset(preset),
      })
    }
  }
  if (!visibility.secondaryInline) {
    if (nodeSelection.length >= 2) {
      moreItems.push(
        {
          id: 'align-center-x',
          label: '水平居中排布',
          testId: 'selection-more-item-align-center-x',
          run: () => alignSelection('center-x'),
        },
        {
          id: 'align-center-y',
          label: '垂直居中排布',
          testId: 'selection-more-item-align-center-y',
          run: () => alignSelection('center-y'),
        },
      )
    }
    if (nodeSelection.length > 0) {
      moreItems.push({
        id: 'duplicate',
        label: '复制选中元素',
        // 快捷键文案统一经 shortcutLabel 格式化(issue #157): macOS 下应显示 ⌘D 而不是 Ctrl/Cmd+D
        title: withShortcutHint('复制选中元素', ['mod', 'd']),
        testId: 'selection-more-item-duplicate',
        icon: <CopyIcon size={14} />,
        run: onDuplicateSelected,
      })
    }
    moreItems.push({
      id: 'history',
      label: '查看元素轨迹',
      title: '在操作日志中追溯修改历史',
      testId: 'selection-more-item-history',
      icon: <HistoryIcon size={14} />,
      run: () => onViewHistory(firstId),
    })
  }

  return (
    <div
      className="selection-toolbar-wrap"
      ref={wrapRef}
      // 与舞台顶行的缩放条 / 归因开关放不到同一行时整体下移
      style={topRowOffset > 0 ? { marginTop: topRowOffset } : undefined}
      onKeyDown={handleWrapKeyDown}
    >
      <div
        className="selection-toolbar"
        data-testid="selection-toolbar"
        data-collapse-level={collapseLevel}
        role="toolbar"
        aria-label="选中元素快捷操作"
        ref={toolbarRef}
      >
        <span className="selbar-count">
          已选 {selectedElements.length}
          {nodeSelection.length >= 2 && nodeSelection.length !== selectedElements.length
            ? ` · 可排版 ${nodeSelection.length}`
            : ''}
        </span>

        {connectorSelection.length > 0 && nodeSelection.length === 0 && (
          <ConnectorToolbarSection
            connectors={connectorSelection}
            showSwatches={visibility.swatchesInline}
            showControls={visibility.secondaryInline}
            onUpdateElements={onUpdateElements}
            onReverseConnectors={onReverseConnectors}
            onEditConnectorLabel={onEditConnectorLabel}
          />
        )}

        {visibility.swatchesInline && shapeSelection.length > 0 && (
          <>
            <span className="selbar-divider" aria-hidden="true" />
            <div className="selbar-swatches" aria-label="快速换色">
              {SWATCH_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="selbar-swatch"
                  title={preset.label}
                  aria-label={`填充 ${preset.label}`}
                  style={{ background: preset.fill, borderColor: preset.stroke }}
                  onClick={() => applyColorPreset(preset)}
                />
              ))}
            </div>
          </>
        )}

        {visibility.secondaryInline && nodeSelection.length >= 2 && (
          <>
            <span className="selbar-divider" aria-hidden="true" />
            <button
              type="button"
              className="selbar-btn"
              title="水平居中排布"
              onClick={() => alignSelection('center-x')}
            >
              水平居中
            </button>
            <button
              type="button"
              className="selbar-btn"
              title="垂直居中排布"
              onClick={() => alignSelection('center-y')}
            >
              垂直居中
            </button>
            <button
              type="button"
              className={`selbar-btn selbar-layout-btn${layoutOpen ? ' is-active' : ''}`}
              data-testid="selection-layout-toggle"
              title="多选智能排版（六向对齐 · 等距分布 · 尺寸统一 · 一键整理）"
              aria-haspopup="dialog"
              aria-expanded={layoutOpen}
              ref={layoutToggleRef}
              onClick={() => {
                setMoreOpen(false)
                setLayoutOpen((prev) => !prev)
              }}
            >
              排版 ▾
            </button>
          </>
        )}

        <span className="selbar-divider" aria-hidden="true" />

        {visibility.secondaryInline && nodeSelection.length > 0 && (
          <button
            type="button"
            className="selbar-icon-btn"
            title={withShortcutHint('复制选中元素', ['mod', 'd'])}
            aria-label="复制选中元素"
            onClick={onDuplicateSelected}
          >
            <CopyIcon size={14} />
          </button>
        )}
        {visibility.secondaryInline && (
          <button
            type="button"
            className="selbar-icon-btn"
            title="在操作日志中追溯修改历史"
            aria-label="查看元素轨迹"
            onClick={() => onViewHistory(firstId)}
          >
            <HistoryIcon size={14} />
          </button>
        )}
        <button
          type="button"
          className="selbar-icon-btn danger"
          title="删除选中元素"
          aria-label="删除选中元素"
          onClick={onDeleteSelected}
        >
          <TrashIcon size={14} />
        </button>

        <button
          type="button"
          className="selbar-ai-btn"
          data-testid="selection-ask-ai"
          title="聚焦画布底部统一指令栏（已自动携带当前选区 Chip）"
          onClick={onFocusCommandBar}
        >
          <SparklesIcon size={13} />问 AI
        </button>

        {visibility.moreVisible && (
          <button
            type="button"
            className="selbar-icon-btn selbar-more-btn"
            data-testid="selection-more-toggle"
            title={MORE_MENU_LABEL}
            aria-label={MORE_MENU_LABEL}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            ref={moreToggleRef}
            onClick={() => {
              setLayoutOpen(false)
              setMoreOpen((prev) => !prev)
            }}
            onKeyDown={handleMoreToggleKeyDown}
          >
            <MoreHorizontalIcon size={14} />
          </button>
        )}
      </div>

      {visibility.secondaryInline && nodeSelection.length >= 2 && layoutOpen && (
        <MultiLayoutPopover
          fitNonce={fitNonce}
          total={selectedElements.length}
          onClose={() => setLayoutOpen(false)}
          nodeCount={nodeSelection.length}
          onAlign={alignSelection}
          onMatchSize={matchSelectionSize}
          onTidyArrange={tidySelection}
          onFlowArrange={flowArrange}
          flowAvailable={flowAvailable}
        />
      )}

      {visibility.moreVisible && moreOpen && (
        <div
          className="selbar-more-popover"
          data-testid="selection-more-popover"
          role="menu"
          aria-label={MORE_MENU_LABEL}
          onKeyDown={handleMenuKeyDown}
        >
          {moreItems.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="selbar-more-item"
              data-testid={item.testId}
              title={item.title}
              onClick={() => runOverflowAction(item.run)}
            >
              <span className="selbar-more-item-icon" aria-hidden="true">
                {item.icon}
              </span>
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SelectionToolbar(props: SelectionToolbarProps) {
  if (props.selectedElements.length === 0) return null
  return <SelectionToolbarContent {...props} />
}
