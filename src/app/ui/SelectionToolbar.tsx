/**
 * 选中元素上下文浮动工具条:快速换色、多选排布、复制、删除、溯源日志与快捷 AI 指令。
 * 宽度不足时不压缩文字,而是按优先级把动作收进「更多」弹层(见 selectionToolbarLayout.ts):
 * 先收色板,再收排布 / 复制 / 操作日志,最后才收「就地微调」;计数、删除与「交由 AI 优化」始终内联。
 * 工具条按整个画布舞台居中;与舞台顶行的缩放条 / 归因开关挤不到同一行时整体下移到它们下方。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { CANVAS_COLOR_PRESETS, type CanvasColorPreset } from '../../canvas/renderer/theme'
import type { CanvasElement } from '../../shared/element'
import { INLINE_QUICK_ACTIONS } from '../../agent/skills/inlineQuickActions'
import { CopyIcon, HistoryIcon, MoreHorizontalIcon, SparklesIcon, TrashIcon } from './icons'
import { withShortcutHint } from '../shortcutLabel'
import {
  computeMultiAlignUpdates,
  type ElementPatchUpdate,
  type MultiAlignMode,
} from './layoutHelpers'
import {
  MAX_SELECTION_COLLAPSE_LEVEL,
  SELECTION_COLLAPSE,
  STAGE_TOP_ROW_SELECTOR,
  measureToolbarOverflowPx,
  measureTopRowOffset,
  resolveToolbarVisibility,
} from './selectionToolbarLayout'

/** 当前模式下就地微调的补充说明（离线演示）：入口的悬停提示与面板里的一行说明 */
export interface InlineAiHint {
  readonly title: string
  readonly note: string
}

export interface SelectionToolbarProps {
  readonly selectedElements: readonly CanvasElement[]
  readonly onUpdateElements: (updates: readonly ElementPatchUpdate[]) => void
  readonly onDuplicateSelected: () => void
  readonly onDeleteSelected: () => void
  readonly onViewHistory: (id: string) => void
  readonly onAskAi: (prompt: string) => void
  /** 就地微调提交回调（未传时回退至 onAskAi） */
  readonly onInlineAskAi?: (prompt: string) => void
  /**
   * 离线演示下就地微调的提示；真实模型下不传。
   * 说明只放在展开后的面板里，不占工具条自身宽度，收纳与下移的实测不受影响。
   */
  readonly inlineAiHint?: InlineAiHint
}

/** 工具条与「更多」弹层共用的色板（前 6 个预设色） */
const SWATCH_PRESETS = CANVAS_COLOR_PRESETS.slice(0, 6)

const INLINE_AI_TOGGLE_TITLE = '在选中节点旁直接下达局部 AI 微调指令'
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
  onUpdateElements,
  onDuplicateSelected,
  onDeleteSelected,
  onViewHistory,
  onAskAi,
  onInlineAskAi,
  inlineAiHint,
}: SelectionToolbarProps) {
  const [inlineOpen, setInlineOpen] = useState(false)
  const [inlinePrompt, setInlinePrompt] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [collapseLevel, setCollapseLevel] = useState<number>(SELECTION_COLLAPSE.none)
  // 每次重新适配自增,让收纳等级已经是 0 时也能再实测一轮
  const [fitNonce, setFitNonce] = useState(0)
  // 为避开舞台顶行控件(缩放条 / 归因开关)而下移的距离;0 表示留在默认位置
  const [topRowOffset, setTopRowOffset] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const moreToggleRef = useRef<HTMLButtonElement>(null)
  // 离线演示下入口的悬停提示改为说明「只有固定效果」;提示文字只在悬停时出现,不占工具条宽度
  const inlineAiTitle = inlineAiHint?.title ?? INLINE_AI_TOGGLE_TITLE
  const shapeSelection = selectedElements.filter((el) => el.type === 'shape')
  const nodeSelection = selectedElements.filter(
    (el) => el.type !== 'connector' && el.type !== 'scene',
  )
  const firstId = selectedElements[0]!.id
  const submitInline = onInlineAskAi ?? onAskAi
  const visibility = resolveToolbarVisibility(collapseLevel)

  const triggerInlinePrompt = (prompt: string) => {
    const trimmed = prompt.trim()
    if (trimmed === '') return
    setInlinePrompt('')
    setInlineOpen(false)
    submitInline(trimmed)
  }

  const handleInlineSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    triggerInlinePrompt(inlinePrompt)
  }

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

  const alignSelection = (mode: MultiAlignMode) => {
    const updates = computeMultiAlignUpdates(nodeSelection, mode)
    if (updates.length > 0) onUpdateElements(updates)
  }

  // 从全部内联开始重新适配。在 ResizeObserver 回调里同步完成,中间状态不会画到屏幕上
  const refit = useCallback(() => {
    flushSync(() => {
      setCollapseLevel(SELECTION_COLLAPSE.none)
      setMoreOpen(false)
      setFitNonce((nonce) => nonce + 1)
    })
  }, [])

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

  // 点击工具条与弹层之外的位置时收起「更多」
  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.selection-toolbar-wrap')) return
      setMoreOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [moreOpen])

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

  // Esc 只收起「更多」并焦点回到入口;不冒泡,避免画布把 Esc 当成清空选中
  const handleWrapKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!moreOpen || event.key !== 'Escape') return
    event.stopPropagation()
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
      label: '查看元素操作日志',
      title: '在操作日志中追溯修改历史',
      testId: 'selection-more-item-history',
      icon: <HistoryIcon size={14} />,
      run: () => onViewHistory(firstId),
    })
  }
  if (!visibility.inlineAiInline) {
    moreItems.push({
      id: 'inline-ai',
      label: '就地微调',
      // 收进弹层后沿用原有 testid 与悬停提示,既有定位方式继续有效
      testId: 'selection-inline-ai-toggle',
      title: inlineAiTitle,
      icon: <SparklesIcon size={14} />,
      run: () => setInlineOpen(true),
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
        <span className="selbar-count">已选 {selectedElements.length}</span>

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
            aria-label="查看元素操作日志"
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

        {visibility.inlineAiInline && (
          <>
            <span className="selbar-divider" aria-hidden="true" />
            <button
              type="button"
              className={`selbar-inline-btn${inlineOpen ? ' active' : ''}`}
              data-testid="selection-inline-ai-toggle"
              aria-expanded={inlineOpen}
              title={inlineAiTitle}
              onClick={() => setInlineOpen((prev) => !prev)}
            >
              就地微调
            </button>
          </>
        )}

        <button
          type="button"
          className="selbar-ai-btn"
          data-testid="selection-ask-ai"
          onClick={() =>
            onAskAi(
              selectedElements.length > 1
                ? `请结合画布上下文解释这 ${selectedElements.length} 个选中元素之间的关系，并优化它们的排布与文案表达。`
                : '请帮我润色当前选中元素的文案，并建议合适的关联节点扩展方案。',
            )
          }
        >
          <SparklesIcon size={13} />
          交由 AI 优化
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
            onClick={() => setMoreOpen((prev) => !prev)}
            onKeyDown={handleMoreToggleKeyDown}
          >
            <MoreHorizontalIcon size={14} />
          </button>
        )}
      </div>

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

      {inlineOpen && (
        <div
          className="selbar-inline-ai-panel"
          data-testid="selection-inline-ai-panel"
          role="region"
          aria-label="节点就地 AI 微调"
        >
          <div className="selbar-inline-ai-chips">
            {INLINE_QUICK_ACTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="selbar-inline-chip"
                onClick={() => triggerInlinePrompt(item.prompt)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {/* 离线演示的说明：只出现在展开后的面板里，说明快捷项在当前模式下的实际效果 */}
          {inlineAiHint !== undefined && (
            <p className="selbar-inline-ai-note" data-testid="selection-inline-ai-mode-note">
              {inlineAiHint.note}
            </p>
          )}
          <form className="selbar-inline-ai-form" onSubmit={handleInlineSubmit}>
            <input
              type="text"
              className="selbar-inline-ai-input"
              data-testid="selection-inline-ai-input"
              aria-label="输入针对选中元素的局部修改指令"
              placeholder="针对选中元素输入局部微调指令…"
              value={inlinePrompt}
              onChange={(event) => setInlinePrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setInlineOpen(false)
                }
              }}
            />
            <button
              type="submit"
              className="selbar-inline-ai-submit"
              data-testid="selection-inline-ai-submit"
              disabled={inlinePrompt.trim() === ''}
            >
              应用
            </button>
          </form>
        </div>
      )}
    </div>
  )
}

export function SelectionToolbar(props: SelectionToolbarProps) {
  if (props.selectedElements.length === 0) return null
  const selectionKey = props.selectedElements.map((el) => el.id).join(',')
  return <SelectionToolbarContent key={selectionKey} {...props} />
}
