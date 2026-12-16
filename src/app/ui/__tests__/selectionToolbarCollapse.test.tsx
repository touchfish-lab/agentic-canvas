/**
 * 选中工具条（issue #147）组件级测试：宽度不足时按优先级收纳，而不是压缩文字。
 * jsdom 没有布局，这里用「舞台可用宽度 + 各子项宽度表」模拟工具条的 clientWidth / scrollWidth
 * （宽度取自 1440×900 下工具条未被压缩时的真机实测值）。
 * 1) 空间充足：全部内联，不出现「更多」；
 * 2) 先收色板：色板进入「更多」，其余动作仍在工具条，弹层里可换色；
 * 3) 再收次级动作：排布 / 复制 / 操作日志进入「更多」且仍可点到；
 * 4) 最窄时「就地微调」也进入「更多」，气泡照常可用；
 * 5) 已到最高等级仍放不下：停在最高等级，不再变化；
 * 6) 舞台变宽后恢复内联并收起「更多」，变窄时继续收纳；
 * 7) Esc 只收起弹层且不冒泡、焦点回到入口；方向键在弹层内移动焦点；点击外部收起；
 * 8) 程序化聚焦一律 preventScroll，弹层内容超高时只滚动弹层自身、不牵动祖先容器；
 * 9) 挤不进舞台顶行缩放条与归因开关之间时整体下移（不靠收纳动作腾位置），放得下时留在顶行；
 * 10) 舞台变宽 / 变窄、顶行控件挂载 / 卸载时重新适配，其它舞台子节点变化不触发。
 * 顶行控件与工具条的布局值（offset*）同样用「舞台宽度 + 控件盒子表」模拟，数值取自真机实测。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { buildConnectorElement } from '../../../canvas/interactions/userTransactions'
import type { CanvasElement } from '../../../shared/element'
import { SelectionToolbar, type SelectionToolbarProps } from '../SelectionToolbar'
import { MAX_SELECTION_COLLAPSE_LEVEL, measureToolbarOverflowPx } from '../selectionToolbarLayout'

/** 各子项的模拟宽度（px） */
const ITEM_WIDTH: Record<string, number> = {
  'selbar-count': 41,
  'selbar-divider': 1,
  'selbar-swatches': 116,
  'selbar-btn': 60,
  'selbar-icon-btn': 28,
  'selbar-inline-btn': 64,
  'selbar-ai-btn': 101,
}
const GAP = 6
const PADDING_AND_BORDER = 20
/** 工具条容器左右各留 12px 的最大宽度约束（见 themes.css） */
const STAGE_SIDE_MARGIN_TOTAL = 24
/** 工具条容器在舞台里的默认位置（距舞台顶部） */
const DEFAULT_WRAP_TOP = 18

/** 舞台留给工具条的可用宽度；每个用例按需设置 */
let availableWidth = 1000
let resizeCallback: (() => void) | null = null
/** 舞台顶行控件的布局盒子：testid → [左, 上, 宽, 高]；每个用例按需设置 */
let topRowBoxes: Record<string, readonly [number, number, number, number]> = {}

const originalOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')!
  .get! as (this: HTMLElement) => HTMLElement | null

function itemWidth(className: string): number {
  const key = className.split(/\s+/).find((name) => name in ITEM_WIDTH)
  return key === undefined ? 0 : ITEM_WIDTH[key]!
}

/** 按当前 DOM 里的子项累加出工具条的自然宽度 */
function naturalWidthOf(toolbar: Element): number {
  const children = Array.from(toolbar.children)
  const sum = children.reduce((acc, child) => acc + itemWidth(child.className), 0)
  return sum + GAP * Math.max(children.length - 1, 0) + PADDING_AND_BORDER
}

function isToolbar(element: Element): boolean {
  return element.getAttribute('data-testid') === 'selection-toolbar'
}

function stubToolbarMetrics() {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return isToolbar(this) ? Math.min(availableWidth, naturalWidthOf(this)) : 0
  })
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    if (!isToolbar(this)) return 0
    return Math.max(Math.min(availableWidth, naturalWidthOf(this)), naturalWidthOf(this))
  })
}

/**
 * 模拟舞台布局：顶行控件按 topRowBoxes 取值；工具条按舞台宽度居中，
 * 容器默认距舞台顶部 18px，下移量即它的上外边距。不设舞台宽度时工具条宽度为 0（等同无布局）。
 */
function stubStageLayout() {
  const boxOf = (element: HTMLElement): readonly [number, number, number, number] | null => {
    const testId = element.getAttribute('data-testid')
    return testId === null ? null : (topRowBoxes[testId] ?? null)
  }
  const stageWidthOf = (element: HTMLElement): number =>
    Number(element.closest('[data-testid="stage"]')?.getAttribute('data-stage-width') ?? 0)
  const toolbarWidthOf = (element: HTMLElement): number => {
    const toolbar = element.classList.contains('selection-toolbar') ? element : toolbarElement()
    const stageWidth = stageWidthOf(element)
    return stageWidth > 0
      ? Math.min(naturalWidthOf(toolbar), Math.max(stageWidth - STAGE_SIDE_MARGIN_TOTAL, 0))
      : 0
  }
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return boxOf(this) !== null
      ? (this.closest('[data-testid="stage"]') as HTMLElement)
      : originalOffsetParent.call(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = boxOf(this)
    if (box !== null) return box[0]
    if (this.classList.contains('selection-toolbar-wrap') && stageWidthOf(this) > 0) {
      return (stageWidthOf(this) - toolbarWidthOf(this)) / 2
    }
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = boxOf(this)
    if (box !== null) return box[1]
    if (this.classList.contains('selection-toolbar-wrap')) {
      return DEFAULT_WRAP_TOP + (Number.parseFloat(this.style.marginTop) || 0)
    }
    return 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = boxOf(this)
    if (box !== null) return box[2]
    return this.matches('.selection-toolbar, .selection-toolbar-wrap') ? toolbarWidthOf(this) : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = boxOf(this)
    if (box !== null) return box[3]
    return this.classList.contains('selection-toolbar') ? 38 : 0
  })
}

/** 已创建的 MutationObserver 实例，用于在舞台子节点变化后手动触发回调 */
const mutationObservers: MockMutationObserver[] = []

class MockMutationObserver {
  readonly observe = vi.fn()
  readonly disconnect = vi.fn()
  readonly takeRecords = vi.fn(() => [])

  constructor(private readonly callback: MutationCallback) {
    mutationObservers.push(this)
  }

  fire() {
    this.callback([], this as unknown as MutationObserver)
  }
}

class MockResizeObserver {
  readonly observe = vi.fn()
  readonly disconnect = vi.fn()
  readonly unobserve = vi.fn()

  constructor(callback: ResizeObserverCallback) {
    resizeCallback = () => callback([], this as unknown as ResizeObserver)
    observers.push(this)
  }
}

/** 已创建的 ResizeObserver 实例，用于断言监听目标 */
const observers: MockResizeObserver[] = []

function makeShape(id: string, x: number): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x, y: 120 },
    size: { width: 180, height: 64 },
    text: id,
    style: { fill: '#ffffff', stroke: '#111111', color: '#111111' },
  }
}

const shapeA = makeShape('shape-a', 140)
const shapeB = makeShape('shape-b', 520)

function makeProps(overrides: Partial<SelectionToolbarProps> = {}): SelectionToolbarProps {
  return {
    selectedElements: [shapeA],
    onUpdateElements: vi.fn(),
    onDuplicateSelected: vi.fn(),
    onDeleteSelected: vi.fn(),
    onViewHistory: vi.fn(),
    onFocusCommandBar: vi.fn(),
    ...overrides,
  }
}

/** 充当画布舞台的容器：按需带上舞台宽度与顶行控件（缩放条 / 归因开关） */
function stageTree(
  props: SelectionToolbarProps,
  stageWidth: number,
  obstacleIds: readonly string[],
) {
  return (
    <div data-testid="stage" data-stage-width={String(stageWidth)}>
      <SelectionToolbar {...props} />
      {obstacleIds.map((testId) => (
        <div key={testId} data-testid={testId} />
      ))}
    </div>
  )
}

/** 把工具条放进一个充当画布舞台的容器里渲染；传了舞台宽度时按 topRowBoxes 一并渲染顶行控件 */
function renderToolbar(props: SelectionToolbarProps = makeProps(), stageWidth = 0) {
  const rendered = render(stageTree(props, stageWidth, Object.keys(topRowBoxes)))
  return { ...rendered, stage: rendered.getByTestId('stage') }
}

function toolbarElement(): HTMLElement {
  return screen.getByTestId('selection-toolbar')
}

function collapseLevel(): string {
  return toolbarElement().getAttribute('data-collapse-level') ?? ''
}

/** 工具条容器：下移量写在它的上外边距上 */
function wrapElement(): HTMLElement {
  return screen.getByTestId('selection-toolbar').parentElement as HTMLElement
}

function fireResize() {
  expect(resizeCallback).not.toBeNull()
  act(() => resizeCallback!())
}

/** 触发监听画布舞台子节点变化的 MutationObserver（对应顶行控件挂载 / 卸载） */
function fireStageMutation() {
  for (const observer of mutationObservers) act(() => observer.fire())
}

beforeEach(() => {
  availableWidth = 1000
  resizeCallback = null
  topRowBoxes = {}
  observers.length = 0
  mutationObservers.length = 0
  stubToolbarMetrics()
  stubStageLayout()
  vi.stubGlobal('ResizeObserver', MockResizeObserver)
  vi.stubGlobal('MutationObserver', MockMutationObserver)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('measureToolbarOverflowPx', () => {
  it('溢出量取 scrollWidth 与 clientWidth 之差', () => {
    renderToolbar()
    const toolbar = toolbarElement()
    Object.defineProperty(toolbar, 'scrollWidth', { value: 505, configurable: true })
    Object.defineProperty(toolbar, 'clientWidth', { value: 483, configurable: true })
    expect(measureToolbarOverflowPx(toolbar)).toBe(22)
    Object.defineProperty(toolbar, 'scrollWidth', { value: 420, configurable: true })
    expect(measureToolbarOverflowPx(toolbar)).toBeLessThanOrEqual(0)
  })
})

describe('SelectionToolbar 宽度不足时按优先级收纳', () => {
  it('空间充足：全部动作内联，不出现「更多」，且不再渲染独立就地 AI 气泡', () => {
    availableWidth = 812
    renderToolbar()
    const toolbar = toolbarElement()

    expect(collapseLevel()).toBe('0')
    expect(within(toolbar).queryByTestId('selection-inline-ai-toggle')).toBeNull()
    expect(within(toolbar).getByTestId('selection-ask-ai')).toBeInTheDocument()
    expect(toolbar.querySelectorAll('.selbar-swatch')).toHaveLength(6)
    expect(within(toolbar).getByRole('button', { name: '复制选中元素' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '查看元素轨迹' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '删除选中元素' })).toBeInTheDocument()
    expect(screen.queryByTestId('selection-more-toggle')).toBeNull()
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
  })

  it('先收色板：色板进入「更多」，排布 / 复制 / 操作日志仍内联且可换色', () => {
    // 宽度放得下收色板后的一级，放不下完整工具条（~406px）
    availableWidth = 360
    const props = makeProps()
    renderToolbar(props)
    const toolbar = toolbarElement()

    expect(collapseLevel()).toBe('1')
    expect(toolbar.querySelectorAll('.selbar-swatches, .selbar-swatch')).toHaveLength(0)
    expect(toolbar.querySelector('.selbar-count')?.textContent).toBe('已选 1')
    expect(within(toolbar).getByRole('button', { name: '复制选中元素' })).toBeInTheDocument()
    expect(within(toolbar).getByTestId('selection-ask-ai')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    const popover = screen.getByTestId('selection-more-popover')
    expect(popover.querySelectorAll('[role="menuitem"]')).toHaveLength(6)
    expect(within(popover).getByTestId('selection-more-item-color-ocean')).toHaveTextContent(
      '填充 海洋蓝',
    )

    fireEvent.click(within(popover).getByTestId('selection-more-item-color-ocean'))
    expect(props.onUpdateElements).toHaveBeenCalledTimes(1)
    expect(props.onUpdateElements).toHaveBeenCalledWith([
      {
        elementId: 'shape-a',
        patch: { style: { fill: '#eef6ff', stroke: '#7fb0e3', color: '#1e3a5f' } },
      },
    ])
    // 点完动作后弹层收起，焦点回到「更多」入口
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
    expect(screen.getByTestId('selection-more-toggle')).toHaveFocus()
  })

  it('再收次级动作：排布 / 复制 / 操作日志进入「更多」，计数 / 删除 / 问 AI 仍内联', () => {
    // 宽度放不下排布与次级动作，触发二级收纳
    availableWidth = 260
    const props = makeProps({ selectedElements: [shapeA, shapeB] })
    renderToolbar(props)
    const toolbar = toolbarElement()

    expect(collapseLevel()).toBe('2')
    expect(toolbar.querySelector('.selbar-count')?.textContent).toBe('已选 2')
    expect(within(toolbar).queryByRole('button', { name: '水平居中排布' })).toBeNull()
    expect(within(toolbar).queryByRole('button', { name: '复制选中元素' })).toBeNull()
    expect(within(toolbar).queryByRole('button', { name: '查看元素轨迹' })).toBeNull()
    expect(within(toolbar).getByRole('button', { name: '删除选中元素' })).toBeInTheDocument()
    expect(within(toolbar).getByTestId('selection-ask-ai')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    const popover = screen.getByTestId('selection-more-popover')
    expect(
      Array.from(popover.querySelectorAll('[role="menuitem"]')).map((item) =>
        item.getAttribute('data-testid'),
      ),
    ).toEqual([
      'selection-more-item-color-ocean',
      'selection-more-item-color-teal',
      'selection-more-item-color-emerald',
      'selection-more-item-color-amber',
      'selection-more-item-color-rose',
      'selection-more-item-color-violet',
      'selection-more-item-align-center-x',
      'selection-more-item-align-center-y',
      'selection-more-item-duplicate',
      'selection-more-item-history',
    ])

    // 收纳后的动作仍能点到：复制、排布、操作日志各自触发原回调
    fireEvent.click(within(popover).getByTestId('selection-more-item-duplicate'))
    expect(props.onDuplicateSelected).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()

    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    fireEvent.click(
      within(screen.getByTestId('selection-more-popover')).getByTestId(
        'selection-more-item-align-center-x',
      ),
    )
    expect(props.onUpdateElements).toHaveBeenCalledTimes(1)
    const updates = vi.mocked(props.onUpdateElements).mock.calls[0]![0]
    expect(updates.map((update) => update.elementId).sort()).toEqual(['shape-a', 'shape-b'])

    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    fireEvent.click(
      within(screen.getByTestId('selection-more-popover')).getByTestId(
        'selection-more-item-history',
      ),
    )
    expect(props.onViewHistory).toHaveBeenCalledWith('shape-a')
  })

  it('点击 AI 按钮聚焦统一画布指令栏，不再弹出独立就地微调面板', () => {
    const props = makeProps()
    renderToolbar(props)
    fireEvent.click(within(toolbarElement()).getByTestId('selection-ask-ai'))
    expect(props.onFocusCommandBar).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('selection-inline-ai-panel')).toBeNull()
  })

  it('最高等级仍放不下：停在最高等级，计数 / 删除 / 问 AI / 更多保持内联', () => {
    availableWidth = 150
    renderToolbar()
    const toolbar = toolbarElement()

    expect(collapseLevel()).toBe(String(MAX_SELECTION_COLLAPSE_LEVEL))
    expect(toolbar.querySelectorAll(':scope > *')).toHaveLength(5)
    expect(within(toolbar).getByTestId('selection-ask-ai')).toBeInTheDocument()
    expect(within(toolbar).getByTestId('selection-more-toggle')).toBeInTheDocument()
    // 变得更窄也不再触发新的渲染层级变化
    availableWidth = 100
    fireResize()
    expect(collapseLevel()).toBe(String(MAX_SELECTION_COLLAPSE_LEVEL))
  })

  it('同时监听画布舞台与工具条自身的尺寸', () => {
    availableWidth = 360
    const { stage } = renderToolbar()
    expect(observers).toHaveLength(1)
    expect(observers[0]!.observe).toHaveBeenCalledWith(stage)
    expect(observers[0]!.observe).toHaveBeenCalledWith(toolbarElement())
  })

  it('舞台变宽后恢复内联并收起「更多」，再变窄时继续按优先级收纳', () => {
    availableWidth = 260
    renderToolbar()
    expect(collapseLevel()).toBe('2')
    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()

    // 右侧面板收起：舞台变宽，全部动作回到工具条
    availableWidth = 812
    fireResize()
    expect(collapseLevel()).toBe('0')
    expect(screen.queryByTestId('selection-more-toggle')).toBeNull()
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
    expect(toolbarElement().querySelectorAll('.selbar-swatch')).toHaveLength(6)

    // 再变窄：回到只收色板的一级
    availableWidth = 360
    fireResize()
    expect(collapseLevel()).toBe('1')
    expect(toolbarElement().querySelectorAll('.selbar-swatch')).toHaveLength(0)
    expect(within(toolbarElement()).getByTestId('selection-ask-ai')).toBeInTheDocument()
    expect(screen.getByTestId('selection-more-toggle')).toBeInTheDocument()
  })

  it('Esc 只收起「更多」且不冒泡到画布，焦点回到入口', () => {
    availableWidth = 360
    const onKeyDown = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <SelectionToolbar {...makeProps()} />
      </div>,
    )
    const toggle = screen.getByTestId('selection-more-toggle')
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    fireEvent.click(toggle)
    const popover = screen.getByTestId('selection-more-popover')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(popover, { key: 'Escape' })
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    // 入口本来就在屏幕内：归还焦点时不带动祖先容器滚动
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
    expect(onKeyDown).not.toHaveBeenCalled()
  })

  it('方向键 / Home / End 在「更多」内移动焦点且不冒泡到画布', () => {
    availableWidth = 360
    const onKeyDown = vi.fn()
    render(
      <div onKeyDown={onKeyDown}>
        <SelectionToolbar {...makeProps()} />
      </div>,
    )
    const toggle = screen.getByTestId('selection-more-toggle')
    fireEvent.click(toggle)
    const popover = screen.getByTestId('selection-more-popover')
    const item = (color: string) =>
      within(popover).getByTestId(`selection-more-item-color-${color}`)

    // 入口上按向下键进入第一项
    fireEvent.keyDown(toggle, { key: 'ArrowDown' })
    expect(item('ocean')).toHaveFocus()
    fireEvent.keyDown(item('ocean'), { key: 'ArrowDown' })
    expect(item('teal')).toHaveFocus()
    fireEvent.keyDown(item('teal'), { key: 'End' })
    expect(item('violet')).toHaveFocus()
    fireEvent.keyDown(item('violet'), { key: 'Home' })
    expect(item('ocean')).toHaveFocus()
    // 首尾循环
    fireEvent.keyDown(item('ocean'), { key: 'ArrowUp' })
    expect(item('violet')).toHaveFocus()
    expect(onKeyDown).not.toHaveBeenCalled()
    expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()
  })

  it('移动焦点时不滚动祖先容器：程序化聚焦一律 preventScroll，弹层内容超高时只滚动弹层自身', () => {
    availableWidth = 360
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    renderToolbar()
    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    const popover = screen.getByTestId('selection-more-popover')
    const item = (color: string) =>
      within(popover).getByTestId(`selection-more-item-color-${color}`)
    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect
    // 弹层可视区 100–200；第二项底部超出 20px，末项顶部在可视区上方 40px
    Object.defineProperty(popover, 'scrollTop', { value: 100, writable: true, configurable: true })
    vi.spyOn(popover, 'getBoundingClientRect').mockReturnValue(rect(100, 200))
    vi.spyOn(item('ocean'), 'getBoundingClientRect').mockReturnValue(rect(120, 150))
    vi.spyOn(item('teal'), 'getBoundingClientRect').mockReturnValue(rect(190, 220))
    vi.spyOn(item('violet'), 'getBoundingClientRect').mockReturnValue(rect(60, 90))

    fireEvent.keyDown(screen.getByTestId('selection-more-toggle'), { key: 'ArrowDown' })
    expect(item('ocean')).toHaveFocus()
    // 完全可见时弹层不滚动
    expect(popover.scrollTop).toBe(100)

    fireEvent.keyDown(item('ocean'), { key: 'ArrowDown' })
    expect(item('teal')).toHaveFocus()
    // 底部超出 20px：只让弹层自身下滚 20px
    expect(popover.scrollTop).toBe(120)

    fireEvent.keyDown(item('teal'), { key: 'End' })
    expect(item('violet')).toHaveFocus()
    // 顶部在可视区上方 40px：只让弹层自身上滚 40px
    expect(popover.scrollTop).toBe(80)

    // 每次程序化聚焦都带 preventScroll，不牵动画布舞台等祖先容器
    expect(focusSpy.mock.calls.length).toBeGreaterThanOrEqual(3)
    for (const call of focusSpy.mock.calls) {
      expect(call[0]).toEqual({ preventScroll: true })
    }
  })

  it('点击工具条与弹层之外的位置收起「更多」，点弹层内部不收起', () => {
    availableWidth = 360
    renderToolbar()
    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    const popover = screen.getByTestId('selection-more-popover')

    fireEvent.pointerDown(within(popover).getByTestId('selection-more-item-color-ocean'))
    expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()

    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
    expect(screen.getByTestId('selection-more-toggle')).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('SelectionToolbar 让开舞台顶行控件', () => {
  /** 左上角缩放条：左 22、上 18、宽 200、高 32（右缘 222，真机实测） */
  const zoomBar = [22, 18, 200, 32] as const
  /** 右上角归因开关：右缘距舞台右缘 22、宽 118、上 18、下缘 51 */
  const legend = (stageWidth: number) => [stageWidth - 22 - 118, 18, 118, 33] as const
  const setStageWidth = (stage: HTMLElement, width: number): void => {
    stage.setAttribute('data-stage-width', String(width))
  }

  it('挤不进缩放条与归因开关之间时下移到整行控件下方 10px，不靠收纳动作腾位置', () => {
    // 1440×900 + 右侧面板展开：舞台 836
    topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(836) }
    renderToolbar(makeProps(), 836)
    const toolbar = toolbarElement()
    // 前提：工具条左缘与缩放条右缘（222）的间距不足 10px
    expect((836 - toolbar.offsetWidth) / 2).toBeLessThan(222 + 10)

    // 归因开关下缘 51 + 间距 10 − 默认位置 18
    expect(wrapElement().style.marginTop).toBe('43px')
    expect(collapseLevel()).toBe('0')
    expect(toolbar.querySelectorAll('.selbar-swatch')).toHaveLength(6)
    expect(screen.queryByTestId('selection-more-toggle')).toBeNull()
  })

  it('放得下时留在顶行：1440×900 与 1366×768 右侧面板收起', () => {
    for (const stageWidth of [1192, 1118]) {
      topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(stageWidth) }
      const { unmount } = renderToolbar(makeProps(), stageWidth)
      const width = toolbarElement().offsetWidth
      // 前提：工具条在缩放条与归因开关之间，且两侧各留 10px 以上
      expect((stageWidth - width) / 2).toBeGreaterThanOrEqual(222 + 10)
      expect((stageWidth + width) / 2).toBeLessThanOrEqual(stageWidth - 140 - 10)
      expect(wrapElement().style.marginTop).toBe('')
      unmount()
    }
  })

  it('舞台变宽后回到顶行，再变窄时重新下移', () => {
    topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(836) }
    const { stage } = renderToolbar(makeProps(), 836)
    expect(wrapElement().style.marginTop).toBe('43px')

    // 右侧面板收起：舞台变宽
    setStageWidth(stage, 1192)
    topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(1192) }
    fireResize()
    expect(wrapElement().style.marginTop).toBe('')

    // 右侧面板再次展开
    setStageWidth(stage, 836)
    topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(836) }
    fireResize()
    expect(wrapElement().style.marginTop).toBe('43px')
  })

  it('顶行控件挂载 / 卸载时重新适配，其它舞台子节点变化不触发', () => {
    // 舞台 500、只有右上角的归因开关（左缘 360）：收掉色板后居中的工具条右缘仍压到它
    topRowBoxes = { 'attribution-legend': legend(500) }
    availableWidth = 400
    const props = makeProps()
    const { rerender } = render(stageTree(props, 500, ['attribution-legend']))
    expect(collapseLevel()).toBe('1')
    // 前提：工具条右缘与归因开关左缘（360）的间距不足 10px
    expect((500 + toolbarElement().offsetWidth) / 2).toBeGreaterThan(360 - 10)
    expect(wrapElement().style.marginTop).toBe('43px')
    fireEvent.click(screen.getByTestId('selection-more-toggle'))
    expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()

    // 顶行控件没变：不重新适配，「更多」弹层保持打开
    fireStageMutation()
    expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()
    expect(wrapElement().style.marginTop).toBe('43px')

    // 关闭归因开关：图例从舞台卸载 → 重新适配，回到顶行
    rerender(stageTree(props, 500, []))
    fireStageMutation()
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    expect(screen.queryByTestId('selection-more-popover')).toBeNull()
    expect(wrapElement().style.marginTop).toBe('')

    // 重新打开：图例挂回 → 再次下移
    rerender(stageTree(props, 500, ['attribution-legend']))
    fireStageMutation()
    expect(wrapElement().style.marginTop).toBe('43px')
  })

  it('监听舞台顶行控件的尺寸与挂载情况，卸载时断开', () => {
    topRowBoxes = { 'viewport-bar': zoomBar, 'attribution-legend': legend(1192) }
    const { stage, unmount } = renderToolbar(makeProps(), 1192)
    expect(observers[0]!.observe).toHaveBeenCalledWith(screen.getByTestId('viewport-bar'))
    expect(observers[0]!.observe).toHaveBeenCalledWith(screen.getByTestId('attribution-legend'))
    const stageObserver = mutationObservers.find((observer) =>
      observer.observe.mock.calls.some(([target]) => target === stage),
    )
    expect(stageObserver).toBeDefined()
    expect(stageObserver!.observe).toHaveBeenCalledWith(stage, { childList: true })

    unmount()
    expect(observers[0]!.disconnect).toHaveBeenCalled()
    expect(stageObserver!.disconnect).toHaveBeenCalled()
  })
})

it('切换节点保留工具条实例并收起二级菜单', () => {
  availableWidth = 260
  const props = makeProps()
  const view = render(<SelectionToolbar {...props} />)
  const original = screen.getByTestId('selection-toolbar')
  fireEvent.click(screen.getByTestId('selection-more-toggle'))
  expect(screen.getByTestId('selection-more-popover')).toBeInTheDocument()
  view.rerender(<SelectionToolbar {...props} selectedElements={[shapeB]} />)
  expect(screen.getByTestId('selection-toolbar')).toBe(original)
  expect(screen.queryByTestId('selection-more-popover')).toBeNull()
})

it('重复排版仍通知检查视野，未改变几何时不提交空更新', () => {
  const props = makeProps({ selectedElements: [shapeA, shapeB], onAfterLayout: vi.fn() })
  renderToolbar(props)
  fireEvent.click(screen.getByTestId('selection-layout-toggle'))
  fireEvent.click(screen.getByTestId('layout-match-size'), { shiftKey: true })
  fireEvent.click(screen.getByTestId('layout-align-top'), { shiftKey: true })
  expect(props.onUpdateElements).not.toHaveBeenCalled()
  expect(props.onAfterLayout).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByTestId('layout-tidy-grid'))
  expect(props.onUpdateElements).toHaveBeenCalledTimes(1)
  expect(props.onAfterLayout).toHaveBeenCalledTimes(3)
  expect(screen.queryByTestId('selection-layout-popover')).toBeNull()
})

it('流向排版后检查视野，Shift 保持面板打开，普通点击收起', () => {
  const props = makeProps({
    selectedElements: [shapeA, shapeB],
    flowConnectors: [buildConnectorElement(shapeA, shapeB, 'bottom', 'top')],
    onAfterLayout: vi.fn(),
  })
  renderToolbar(props)
  fireEvent.click(screen.getByTestId('selection-layout-toggle'))
  const panel = screen.getByTestId('selection-layout-popover')
  expect(panel).toHaveTextContent('按住 Shift')
  fireResize()
  expect(panel).toBeInTheDocument()
  fireEvent.click(screen.getByTestId('layout-flow-tb'), { shiftKey: true })
  expect(panel).toBeInTheDocument()
  expect(props.onAfterLayout).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByTestId('layout-flow-lr'))
  expect(props.onUpdateElements).toHaveBeenCalledTimes(2)
  expect(props.onAfterLayout).toHaveBeenCalledTimes(2)
  expect(screen.queryByTestId('selection-layout-popover')).toBeNull()
})
