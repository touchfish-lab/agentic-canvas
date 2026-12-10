/**
 * F9.5 · issue #147 回归：选中工具条在右侧面板展开时文字单行完整显示。
 *
 * - 1440×900 与 1366×768 × 右侧面板展开 / 收起：单选一个图形与多选 12 个元素时，计数、就地微调、
 *   交由 AI 优化等文字都单行完整显示（scrollWidth <= clientWidth、不超过单行行高），
 *   工具条整体在画布舞台内水平居中并留出两侧留白，子元素包围盒互不重叠
 * - 工具条按整个舞台居中后变宽，不得盖住舞台顶行的缩放条（左）与归因开关（右）：
 *   两块控件之间放不下时整体下移到顶行下方（留 8–12px），放得下时留在顶行；8 套主题预设下同样不重叠
 * - 宽度不足时按优先级收进「更多」（先色板 → 再排布 / 复制 / 操作日志 → 最后就地微调），
 *   收纳后的动作仍能从「更多」里点到；舞台变宽后恢复内联
 * - 8 套主题预设下工具条与「更多」弹层的子元素包围盒互不重叠，弹层文字对比度不低于 4.5:1
 *
 * 几何断言一律使用「舞台内容坐标」：画布舞台内容有溢出，自动化点击触发的 scrollIntoView
 * 可能让它带上滚动偏移，而这里要验证的是元素相对舞台的布局，与滚动状态无关。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { THEME_PRESETS } from '../../../src/app/themePresets'
import { createEmptyCanvasDocument } from '../../../src/shared/element'
import {
  expectMinVisibleFontSize,
  expectTextContrastAtLeast,
  switchThemePreset,
} from '../../helpers/a11y'
import {
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  seedAttributionLensEnabled,
} from '../../helpers/workbench'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

interface ToolbarChild {
  readonly className: string
  readonly text: string
  readonly box: Box
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollHeight: number
  readonly clientHeight: number
  /** 文字行数 */
  readonly lineCount: number
  /** 单行行高（px） */
  readonly textLineHeight: number
  readonly whiteSpace: string
  readonly flexShrink: string
}

interface TopRowControl {
  readonly testId: string
  readonly box: Box
}

interface ToolbarLayout {
  readonly collapseLevel: string
  /** 画布舞台滚动口（舞台内容坐标，左上角为原点） */
  readonly stage: Box
  readonly toolbar: Box
  readonly toolbarOverflow: number
  /** 实际占位的舞台顶行控件 */
  readonly topRow: readonly TopRowControl[]
  readonly children: readonly ToolbarChild[]
}

/** 问题复现窗口：1366×768 与 1440×900 */
const COMMON_VIEWPORTS = [
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
] as const

/**
 * 画布舞台顶行上与工具条默认位置同高的既有控件：左上角缩放条、右上角归因开关、专注模式的浮岛。
 * 这里独立枚举而不复用实现里的选择器，实现漏掉任何一块都会被下面的断言发现。
 */
const TOP_ROW_CONTROL_TEST_IDS = ['viewport-bar', 'attribution-legend', 'zen-hud'] as const

/** 工具条与画布舞台两侧的留白（.selection-toolbar-wrap 的 max-width: calc(100% - 24px)） */
const STAGE_SIDE_MARGIN = 12
/** 工具条放不进顶行两块控件之间时，下移到整行控件下方并留出的间距范围 */
const TOP_ROW_GAP_MIN = 8
const TOP_ROW_GAP_MAX = 12
/** 舞台顶行的范围：上缘在舞台顶部这么多像素以内的控件算顶行（专注模式下缩放条在底部，不算） */
const STAGE_TOP_ROW_MAX_Y = 100
/** 单行工具条（含内边距与边框）高 38px */
const SINGLE_ROW_TOOLBAR_MAX_HEIGHT = 40
/** 带文字按钮的固定高度 26px */
const TOOLBAR_BUTTON_MAX_HEIGHT = 27
/** 「已选 N」计数的单行上限: 元素盒在 Windows 与 Linux 上都是 15px, 折成两行至少 24px */
const COUNT_SINGLE_LINE_MAX_HEIGHT = 20

const NODE_IDS = Array.from({ length: 12 }, (_, index) => `node-${index}`)

/** 预置 12 个图形节点：既覆盖单选（带色板）也覆盖多选（带排布按钮、计数「已选 12」） */
function seedTwelveShapes() {
  const elements = Object.fromEntries(
    NODE_IDS.map((id, index) => [
      id,
      {
        id,
        type: 'shape' as const,
        shapeKind: 'rectangle' as const,
        position: { x: 200 + (index % 4) * 240, y: 160 + Math.floor(index / 4) * 150 },
        size: { width: 180, height: 64 },
        text: `节点 ${index + 1}`,
        style: {},
      },
    ]),
  )
  return { ...createEmptyCanvasDocument({ id: 'canvas-issue-147' }), elements }
}

function sameBox(left: Box | null, right: Box | null): boolean {
  if (left === null || right === null) return left === right
  return (
    Math.abs(left.x - right.x) < 0.5 &&
    Math.abs(left.y - right.y) < 0.5 &&
    Math.abs(left.width - right.width) < 0.5 &&
    Math.abs(left.height - right.height) < 0.5
  )
}

/** 等待进场动画与舞台尺寸变化完全停止：包围盒连续 0.3 秒不变 */
async function waitForStableBox(locator: Locator): Promise<Box> {
  let previous: Box | null = null
  let stableCount = 0
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const current = await locator.boundingBox()
    expect(current).not.toBeNull()
    if (sameBox(current, previous)) {
      stableCount += 1
      if (stableCount >= 6) return current!
    } else {
      stableCount = 0
    }
    previous = current
    await locator.page().waitForTimeout(50)
  }
  throw new Error('元素包围盒在 5 秒内未稳定')
}

/**
 * 把舞台内元素的包围盒换算到「舞台内容坐标」（以舞台滚动口左上角为原点）。
 * 画布舞台是 overflow: hidden 且内容有溢出的容器，自动化点击触发的 scrollIntoView 可能让它带上滚动偏移；
 * 布局断言只关心元素相对舞台的位置，所以一律用内容坐标，不受滚动状态影响。
 */
function toStageContentBoxes(page: Page, selector: string | null) {
  return page.evaluate((innerSelector) => {
    const stage = document.querySelector<HTMLElement>('.canvas-stage')
    if (stage === null) throw new Error('未找到画布舞台')
    const stageRect = stage.getBoundingClientRect()
    const originX = stageRect.left - stage.scrollLeft
    const originY = stageRect.top - stage.scrollTop
    const toBox = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return {
        x: rect.left - originX,
        y: rect.top - originY,
        width: rect.width,
        height: rect.height,
      }
    }
    return {
      // 舞台滚动口（内边距盒）在内容坐标下即原点处的矩形
      scrollport: { x: 0, y: 0, width: stage.clientWidth, height: stage.clientHeight },
      boxes:
        innerSelector === null ? [] : Array.from(document.querySelectorAll(innerSelector), toBox),
    }
  }, selector)
}

/** 读取选中工具条及其全部直接子元素的实测布局（舞台内容坐标） */
function readToolbarLayout(page: Page): Promise<ToolbarLayout> {
  return page.evaluate((topRowTestIds) => {
    // 文字行数按各文字片段矩形去重后的顶边数量统计，行高取其中最大者
    const textLines = (element: Element) => {
      const tops = new Set<number>()
      let lineHeight = 0
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') continue
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const rect of range.getClientRects()) {
          tops.add(Math.round(rect.top))
          lineHeight = Math.max(lineHeight, rect.height)
        }
      }
      return { lineCount: tops.size, textLineHeight: lineHeight }
    }
    const toolbar = document.querySelector<HTMLElement>('.selection-toolbar')
    const stage = document.querySelector<HTMLElement>('.canvas-stage')
    if (toolbar === null || stage === null) throw new Error('未找到选中工具条或画布舞台')
    const stageRect = stage.getBoundingClientRect()
    const originX = stageRect.left - stage.scrollLeft
    const originY = stageRect.top - stage.scrollTop
    const toBox = (element: Element) => {
      const rect = element.getBoundingClientRect()
      return {
        x: rect.left - originX,
        y: rect.top - originY,
        width: rect.width,
        height: rect.height,
      }
    }
    const children = Array.from(toolbar.children).map((child) => {
      const element = child as HTMLElement
      const style = getComputedStyle(element)
      return {
        className: element.className,
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
        box: toBox(element),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        ...textLines(element),
        whiteSpace: style.whiteSpace,
        flexShrink: style.flexShrink,
      }
    })
    const drawer = document.querySelector<HTMLElement>('.workbench-drawer')
    const drawerWidth = drawer !== null ? drawer.getBoundingClientRect().width : 0
    return {
      collapseLevel: toolbar.getAttribute('data-collapse-level') ?? '',
      // 浮层抽屉展开时工具条在未被遮挡的区域内居中与收纳（画布舞台与 <svg> 尺寸不变）
      stage: {
        x: 0,
        y: 0,
        width: Math.max(0, stage.clientWidth - drawerWidth),
        height: stage.clientHeight,
      },
      toolbar: toBox(toolbar),
      toolbarOverflow: toolbar.scrollWidth - toolbar.clientWidth,
      // 舞台顶行控件：只取当前实际占位的（归因开关关闭、非专注模式时对应控件不渲染）
      topRow: topRowTestIds.flatMap((testId) => {
        const control = stage.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
        if (control === null) return []
        const box = toBox(control)
        return box.width > 0 && box.height > 0 ? [{ testId, box }] : []
      }),
      children,
    }
  }, TOP_ROW_CONTROL_TEST_IDS)
}

/**
 * 舞台顶行控件：上缘在舞台顶部这一带之内的控件（专注模式下缩放条移到舞台底部，不算顶行）。
 * 返回整行的范围 [上缘, 下缘]，没有控件时为 null。
 */
function stageTopRowBand(
  layout: ToolbarLayout,
): { readonly top: number; readonly bottom: number } | null {
  const inRow = layout.topRow.filter((control) => control.box.y < STAGE_TOP_ROW_MAX_Y)
  if (inRow.length === 0) return null
  return {
    top: Math.min(...inRow.map((control) => control.box.y)),
    bottom: Math.max(...inRow.map((control) => control.box.y + control.box.height)),
  }
}

/** 两个包围盒的间距：互不相交时为横向或纵向留白中较大者，相交时为负值 */
function gapBetween(left: Box, right: Box): number {
  const horizontalGap = Math.max(right.x - (left.x + left.width), left.x - (right.x + right.width))
  const verticalGap = Math.max(right.y - (left.y + left.height), left.y - (right.y + right.height))
  return Math.max(horizontalGap, verticalGap)
}

/**
 * 断言工具条相对舞台顶行的位置：放不进顶行两块控件之间时在整行控件下方 8–12px，
 * 放得下时留在顶行（与顶行控件处在同一高度带）。
 */
function expectToolbarPlacement(
  layout: ToolbarLayout,
  expected: '顶行下方' | '顶行',
  label: string,
): void {
  const band = stageTopRowBand(layout)
  expect(band, `${label}：舞台顶行控件`).not.toBeNull()
  if (expected === '顶行下方') {
    const droppedLabel = `${label}：下移后的工具条上缘（顶行 ${band!.top.toFixed(1)}–${band!.bottom.toFixed(1)}px）`
    expect(layout.toolbar.y, droppedLabel).toBeGreaterThanOrEqual(
      band!.bottom + TOP_ROW_GAP_MIN - 0.5,
    )
    expect(layout.toolbar.y, droppedLabel).toBeLessThanOrEqual(band!.bottom + TOP_ROW_GAP_MAX + 0.5)
    return
  }
  expect(layout.toolbar.y, `${label}：留在顶行的工具条上缘`).toBeLessThan(band!.bottom - 1)
  expect(
    layout.toolbar.y + layout.toolbar.height,
    `${label}：留在顶行的工具条下缘`,
  ).toBeGreaterThan(band!.top + 1)
}

function childByClass(layout: ToolbarLayout, className: string): ToolbarChild {
  const child = layout.children.find((item) => item.className.split(/\s+/).includes(className))
  if (child === undefined) throw new Error(`工具条里没有 .${className}`)
  return child
}

function childByText(layout: ToolbarLayout, text: string): ToolbarChild | undefined {
  return layout.children.find((item) => item.text === text)
}

function expectFullyInside(inner: Box, outer: Box, tolerance: number, label: string): void {
  expect(inner.x, `${label}：左缘`).toBeGreaterThanOrEqual(outer.x - tolerance)
  expect(inner.y, `${label}：上缘`).toBeGreaterThanOrEqual(outer.y - tolerance)
  expect(inner.x + inner.width, `${label}：右缘`).toBeLessThanOrEqual(
    outer.x + outer.width + tolerance,
  )
  expect(inner.y + inner.height, `${label}：下缘`).toBeLessThanOrEqual(
    outer.y + outer.height + tolerance,
  )
}

function expectDisjoint(left: Box, right: Box, label: string): void {
  const separated =
    left.x + left.width <= right.x + 0.5 ||
    right.x + right.width <= left.x + 0.5 ||
    left.y + left.height <= right.y + 0.5 ||
    right.y + right.height <= left.y + 0.5
  expect(separated, `${label}：两处包围盒不应重叠`).toBe(true)
}

/** 断言工具条是一行：不换行、不收缩、不溢出，整体居中落在舞台内，子元素互不重叠，且不盖住舞台顶行控件 */
function expectSingleRowToolbar(
  layout: ToolbarLayout,
  expected: { readonly collapseLevel: string; readonly count: string; readonly label: string },
): void {
  const { label } = expected
  expect(layout.collapseLevel, `${label}：收纳等级`).toBe(expected.collapseLevel)
  expect(layout.toolbarOverflow, `${label}：工具条内容溢出量`).toBeLessThanOrEqual(0)
  expect(layout.toolbar.height, `${label}：工具条高度`).toBeLessThanOrEqual(
    SINGLE_ROW_TOOLBAR_MAX_HEIGHT,
  )

  // 修复前容器只拿得到舞台一半的宽度；现在按整个舞台居中，两侧各留 12px
  expectFullyInside(layout.toolbar, layout.stage, 0.5, `${label}：工具条`)
  expect(layout.toolbar.x - layout.stage.x, `${label}：工具条距舞台左缘`).toBeGreaterThanOrEqual(
    STAGE_SIDE_MARGIN - 0.5,
  )
  expect(
    layout.stage.x + layout.stage.width - (layout.toolbar.x + layout.toolbar.width),
    `${label}：工具条距舞台右缘`,
  ).toBeGreaterThanOrEqual(STAGE_SIDE_MARGIN - 0.5)
  const stageCenterX = layout.stage.x + layout.stage.width / 2
  const toolbarCenterX = layout.toolbar.x + layout.toolbar.width / 2
  expect(
    Math.abs(toolbarCenterX - stageCenterX),
    `${label}：工具条水平居中偏差`,
  ).toBeLessThanOrEqual(1)

  // 工具条按整个舞台居中后变宽：与顶行的缩放条 / 归因开关两两不相交（留白不小于 8px），控件都在舞台内
  const topRowIds = layout.topRow.map((control) => control.testId)
  expect(topRowIds, `${label}：舞台顶行控件`).toContain('viewport-bar')
  for (const control of layout.topRow) {
    const controlLabel = `${label} 顶行控件 ${control.testId}`
    expectFullyInside(control.box, layout.stage, 0.5, controlLabel)
    expect(
      gapBetween(layout.toolbar, control.box),
      `${controlLabel}：与工具条的留白`,
    ).toBeGreaterThanOrEqual(TOP_ROW_GAP_MIN - 0.5)
  }

  for (const child of layout.children) {
    const childLabel = `${label} .${child.className || child.text}`
    expect(child.whiteSpace, `${childLabel}：white-space`).toBe('nowrap')
    expect(child.flexShrink, `${childLabel}：flex-shrink`).toBe('0')
    expect(child.scrollWidth, `${childLabel}：scrollWidth`).toBeLessThanOrEqual(child.clientWidth)
    if (child.text !== '') {
      expect(child.lineCount, `${childLabel}：文字行数`).toBe(1)
      expect(child.scrollHeight, `${childLabel}：scrollHeight`).toBeLessThanOrEqual(
        child.clientHeight,
      )
    }
    expectFullyInside(child.box, layout.toolbar, 0.5, childLabel)
  }
  for (let i = 0; i < layout.children.length; i += 1) {
    for (let j = i + 1; j < layout.children.length; j += 1) {
      expectDisjoint(
        layout.children[i]!.box,
        layout.children[j]!.box,
        `${label}：第 ${i + 1} 与第 ${j + 1} 个子元素`,
      )
    }
  }

  // 巡查点名的三处文字：计数不超过单行高度，按钮不超过固定高度
  const count = childByClass(layout, 'selbar-count')
  expect(count.text, `${label}：计数文案`).toBe(expected.count)
  // 计数的高度不能拿文字行高当上限: Linux 上 11.5px 字体的文字矩形约 12px、元素盒仍是 15px,
  // Windows 上两者都是 15px。文字行数已在上面断言为 1, 这里只用固定的单行上限兜底(折成两行至少 24px)。
  expect(count.box.height, `${label}：计数高度`).toBeLessThanOrEqual(COUNT_SINGLE_LINE_MAX_HEIGHT)
  const askAi = childByClass(layout, 'selbar-ai-btn')
  expect(askAi.text, `${label}：交由 AI 优化文案`).toBe('交由 AI 优化')
  expect(askAi.box.height, `${label}：交由 AI 优化高度`).toBeLessThanOrEqual(
    TOOLBAR_BUTTON_MAX_HEIGHT,
  )
  if (expected.collapseLevel !== '3') {
    const inlineAi = childByClass(layout, 'selbar-inline-btn')
    expect(inlineAi.text, `${label}：就地微调文案`).toBe('就地微调')
    expect(inlineAi.box.height, `${label}：就地微调高度`).toBeLessThanOrEqual(
      TOOLBAR_BUTTON_MAX_HEIGHT,
    )
  }
}

async function setRightPanel(page: Page, expanded: boolean): Promise<void> {
  const toggle = page.getByTestId('toggle-right-workbench-btn')
  const isExpanded = (await toggle.getAttribute('aria-pressed')) === 'true'
  if (isExpanded !== expanded) await toggle.click()
  const workbench = page.getByTestId('right-workbench')
  if (expanded) await expect(workbench).toBeVisible()
  else await expect(workbench).toHaveCount(0)
  await waitForStableBox(page.getByTestId('selection-toolbar'))
}

async function readStageWidth(page: Page): Promise<number> {
  return page.locator('.canvas-stage').evaluate((element) => {
    const drawer = document.querySelector<HTMLElement>('.workbench-drawer')
    const drawerWidth = drawer !== null ? drawer.getBoundingClientRect().width : 0
    return Math.max(0, element.getBoundingClientRect().width - drawerWidth)
  })
}

/** 把右侧面板拖到最宽，让画布舞台窄到工具条必须收纳 */
async function dragRightPanelToWidest(page: Page): Promise<void> {
  const handle = page.locator('.right-resize-handle')
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  const startY = box!.y + box!.height / 2
  await page.mouse.move(box!.x + box!.width / 2, startY)
  await page.mouse.down()
  await page.mouse.move(box!.x - 600, startY, { steps: 10 })
  await page.mouse.up()
  await waitForStableBox(page.getByTestId('selection-toolbar'))
}

async function openMoreMenu(page: Page): Promise<Locator> {
  // 先等工具条自身的进场动画结束再点入口，避免自动化点击落在动画中间
  await waitForStableBox(page.getByTestId('selection-toolbar'))
  await page.getByTestId('selection-more-toggle').click()
  const popover = page.getByTestId('selection-more-popover')
  await expect(popover).toBeVisible()
  await waitForStableBox(popover)
  return popover
}

async function readMoreItemIds(popover: Locator): Promise<string[]> {
  return popover
    .locator('[role="menuitem"]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid') ?? ''))
}

test.describe('F9 体验巡查修复回归 · issue #147 选中工具条布局', () => {
  // 归因透镜(#195)默认关闭;本套件验证顶行含图例的旧布局,显式预置开启偏好
  test.beforeEach(async ({ page }) => {
    await seedAttributionLensEnabled(page)
  })

  for (const viewport of COMMON_VIEWPORTS) {
    test(`@F9.5 ${viewport.width}×${viewport.height} 下右侧面板展开 / 收起时，单选与多选的工具条文字都单行完整显示`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport)
      await openSeededCanvasWorkspace(page, { document: seedTwelveShapes() })
      const toolbar = page.getByTestId('selection-toolbar')
      await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(12)

      // 单选工具条的自然宽度：修复前容器只拿得到舞台一半，放不下这个宽度才出现折行
      await page.locator(`.canvas-frame svg g[data-element-id="${NODE_IDS[0]}"]`).click()
      await expect(page.locator('.selbar-count')).toHaveText('已选 1')
      await waitForStableBox(toolbar)
      const naturalWidth = (await readToolbarLayout(page)).toolbar.width
      expect(naturalWidth).toBeGreaterThan(400)

      for (const expanded of [true, false]) {
        await setRightPanel(page, expanded)
        const panelState = `${viewport.width}×${viewport.height} 右侧面板${expanded ? '展开' : '收起'}`
        const stageWidth = await readStageWidth(page)
        if (expanded) {
          // 复现巡查现场：面板展开后舞台约 762 / 836px，一半宽度放不下工具条
          expect(stageWidth, `${panelState}：画布舞台宽度`).toBeLessThan(viewport.width * 0.65)
          expect(stageWidth / 2, `${panelState}：旧布局可用宽度不足以放下工具条`).toBeLessThan(
            naturalWidth,
          )
        } else {
          expect(stageWidth, `${panelState}：画布舞台宽度`).toBeGreaterThan(viewport.width * 0.75)
        }

        // 选中一个图形元素（上一轮多选仍在时，点击组内元素属于整组拖拽手势、不会收窄选区，先清空）
        await page.keyboard.press('Escape')
        await expect(toolbar).toHaveCount(0)
        await page.locator(`.canvas-frame svg g[data-element-id="${NODE_IDS[0]}"]`).click()
        await expect(page.locator('.selbar-count')).toHaveText('已选 1')
        await waitForStableBox(toolbar)
        const single = await readToolbarLayout(page)
        expectSingleRowToolbar(single, {
          collapseLevel: '0',
          count: '已选 1',
          label: `${panelState} 单选`,
        })
        // 缩放条与归因开关都在：面板展开时舞台放不下 → 下移到顶行下方；收起后放得下 → 留在顶行
        expect(
          single.topRow.map((control) => control.testId),
          `${panelState} 单选：舞台顶行控件`,
        ).toEqual(expect.arrayContaining(['viewport-bar', 'attribution-legend']))
        expectToolbarPlacement(single, expanded ? '顶行下方' : '顶行', `${panelState} 单选`)
        // 常见宽度下不过度收纳：色板与其余全部动作都留在工具条上，且宽度没有被压缩
        expect(childByClass(single, 'selbar-swatches').box.width).toBeGreaterThan(100)
        await expect(toolbar.locator('.selbar-swatch')).toHaveCount(6)
        expect(childByClass(single, 'selbar-count').box.width).toBeGreaterThan(35)
        expect(childByClass(single, 'selbar-inline-btn').box.width).toBeGreaterThan(55)
        expect(childByClass(single, 'selbar-ai-btn').box.width).toBeGreaterThan(90)

        // 多选 12 个元素：计数「已选 12」与排布按钮同样不折行
        await page.keyboard.press('Control+a')
        await expect(page.locator('.selbar-count')).toHaveText('已选 12')
        await waitForStableBox(toolbar)
        const multi = await readToolbarLayout(page)
        expectSingleRowToolbar(multi, {
          collapseLevel: '0',
          count: '已选 12',
          label: `${panelState} 多选`,
        })
        expect(
          multi.topRow.map((control) => control.testId),
          `${panelState} 多选：舞台顶行控件`,
        ).toEqual(expect.arrayContaining(['viewport-bar', 'attribution-legend']))
        expectToolbarPlacement(multi, expanded ? '顶行下方' : '顶行', `${panelState} 多选`)
        for (const label of ['水平居中', '垂直居中']) {
          const alignButton = childByText(multi, label)
          expect(alignButton, `${panelState} 多选：${label}按钮`).toBeDefined()
          expect(alignButton!.box.height, `${panelState} 多选：${label}高度`).toBeLessThanOrEqual(
            TOOLBAR_BUTTON_MAX_HEIGHT,
          )
        }
      }
    })
  }

  test('@F9.5 宽度不足时按优先级收进「更多」，收纳后的动作仍可点到，舞台变宽后恢复内联', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 700 })
    await openBlankCanvasWorkspace(page)
    // 窄窗口下右侧面板默认收起（issue #153）：本用例要复现面板展开后的窄舞台，先显式展开一次
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    const toolbar = page.getByTestId('selection-toolbar')
    const elements = page.locator('.canvas-frame svg g[data-element-id]')

    // 新建一个矩形并保持选中
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(elements).toHaveCount(1)
    await expect(page.locator('.selbar-count')).toHaveText('已选 1')
    await waitForStableBox(toolbar)

    // 1024 宽 + 面板展开（舞台约 450px）：先收色板，其余动作仍在工具条上
    let layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, { collapseLevel: '1', count: '已选 1', label: '1024 宽 单选' })
    expect(toolbar.locator('.selbar-swatches')).toHaveCount(0)
    expect(toolbar.getByTestId('selection-inline-ai-toggle')).toBeVisible()
    expect(toolbar.getByTestId('selection-ask-ai')).toBeVisible()
    expect(toolbar.getByRole('button', { name: '删除选中元素' })).toBeVisible()
    expect(toolbar.getByRole('button', { name: '复制选中元素' })).toBeVisible()

    // 收进「更多」的色板仍能点到：选琥珀橙后节点填充色随之变化
    const shapeRect = elements.first().locator('rect').first()
    const fillBefore = await shapeRect.getAttribute('fill')
    let popover = await openMoreMenu(page)
    expect(await readMoreItemIds(popover)).toEqual([
      'selection-more-item-color-ocean',
      'selection-more-item-color-teal',
      'selection-more-item-color-emerald',
      'selection-more-item-color-amber',
      'selection-more-item-color-rose',
      'selection-more-item-color-violet',
    ])
    await popover.getByTestId('selection-more-item-color-amber').click()
    await expect(page.getByTestId('selection-more-popover')).toHaveCount(0)
    await expect(shapeRect).toHaveAttribute('fill', '#fffbeb')
    expect(fillBefore).not.toBe('#fffbeb')

    // 收起右侧面板 → 舞台变宽：全部动作回到工具条，「更多」入口消失
    await setRightPanel(page, false)
    layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, { collapseLevel: '0', count: '已选 1', label: '面板收起后' })
    await expect(toolbar.locator('.selbar-swatch')).toHaveCount(6)
    await expect(page.getByTestId('selection-more-toggle')).toHaveCount(0)

    // 面板展开并把窗口缩到 800 宽（舞台约 380px）：排布 / 复制 / 操作日志也进「更多」
    await setRightPanel(page, true)
    await page.setViewportSize({ width: 800, height: 700 })
    await waitForStableBox(toolbar)
    expect(await readStageWidth(page)).toBeLessThan(450)
    layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, { collapseLevel: '2', count: '已选 1', label: '800 宽 单选' })
    expect(toolbar.getByRole('button', { name: '复制选中元素' })).toHaveCount(0)
    expect(toolbar.getByTestId('selection-inline-ai-toggle')).toBeVisible()

    popover = await openMoreMenu(page)
    expect(await readMoreItemIds(popover)).toEqual([
      'selection-more-item-color-ocean',
      'selection-more-item-color-teal',
      'selection-more-item-color-emerald',
      'selection-more-item-color-amber',
      'selection-more-item-color-rose',
      'selection-more-item-color-violet',
      'selection-more-item-duplicate',
      'selection-more-item-history',
    ])
    await popover.getByTestId('selection-more-item-duplicate').click()
    await expect(page.getByTestId('selection-more-popover')).toHaveCount(0)
    await expect(elements).toHaveCount(2)

    popover = await openMoreMenu(page)
    await popover.getByTestId('selection-more-item-history').click()
    await expect(page.getByTestId('selection-more-popover')).toHaveCount(0)
    await expect(page.getByTestId('right-tab-audit')).toHaveAttribute('aria-selected', 'true')

    // 键盘路径：在入口与菜单项之间移动焦点、Esc 收起，都不滚动画布舞台，焦点回到入口
    const readStageScrollTop = () =>
      page.locator('.canvas-stage').evaluate((element) => element.scrollTop)
    const focusedTestId = () =>
      page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')
    await page.getByTestId('selection-more-toggle').focus()
    const scrollTopBeforeKeyboard = await readStageScrollTop()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('selection-more-popover')).toBeVisible()
    await page.keyboard.press('ArrowDown')
    expect(await focusedTestId()).toBe('selection-more-item-color-ocean')
    await page.keyboard.press('End')
    expect(await focusedTestId()).toBe('selection-more-item-history')
    await page.keyboard.press('Home')
    expect(await focusedTestId()).toBe('selection-more-item-color-ocean')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('selection-more-popover')).toHaveCount(0)
    await expect(page.getByTestId('selection-more-toggle')).toBeFocused()
    expect(await readStageScrollTop(), '键盘操作不应滚动画布舞台').toBe(scrollTopBeforeKeyboard)

    // 再缩到 700 宽（舞台约 280px）：最后才把「就地微调」收进「更多」，气泡照常可用
    await page.setViewportSize({ width: 700, height: 700 })
    await waitForStableBox(toolbar)
    layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, { collapseLevel: '3', count: '已选 1', label: '700 宽 单选' })
    await expect(toolbar.getByTestId('selection-inline-ai-toggle')).toHaveCount(0)
    await expect(toolbar.getByTestId('selection-ask-ai')).toBeVisible()

    popover = await openMoreMenu(page)
    const itemIds = await readMoreItemIds(popover)
    expect(itemIds).toHaveLength(9)
    expect(itemIds).toContain('selection-more-item-duplicate')
    expect(itemIds.at(-1)).toBe('selection-inline-ai-toggle')
    const inlinePanel = page.getByTestId('selection-inline-ai-panel')
    await popover.getByTestId('selection-inline-ai-toggle').click()
    await expect(page.getByTestId('selection-more-popover')).toHaveCount(0)
    await expect(inlinePanel).toBeVisible()
    await inlinePanel.getByTestId('selection-inline-ai-input').fill('把这块文字改短一些')
    await inlinePanel.getByTestId('selection-inline-ai-submit').click()
    await expect(inlinePanel).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toContainText('把这块文字改短一些')

    // 窗口放宽后面板展开也不再收纳：全部动作恢复内联
    await page.setViewportSize({ width: 1440, height: 900 })
    await waitForStableBox(toolbar)
    layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, { collapseLevel: '0', count: '已选 1', label: '放宽到 1440 后' })
    await expect(toolbar.getByTestId('selection-inline-ai-toggle')).toBeVisible()
    await expect(toolbar.locator('.selbar-swatch')).toHaveCount(6)
  })

  test('@F9.5 8 套主题预设下工具条完整内联且子元素包围盒互不重叠', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await openSeededCanvasWorkspace(page, { document: seedTwelveShapes() })
    const toolbar = page.getByTestId('selection-toolbar')
    const appShell = page.locator('.app-shell')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(12)

    // 多选 12 个且右侧抽屉展开：工具条最宽（计数 + 色板 + 排布按钮 + 图标 + 就地微调 + 交由 AI 优化）
    await page.locator(`.canvas-frame svg g[data-element-id="${NODE_IDS[0]}"]`).click()
    await page.keyboard.press('Control+a')
    await expect(page.locator('.selbar-count')).toHaveText('已选 12')
    await setRightPanel(page, true)
    await waitForStableBox(toolbar)

    expect(THEME_PRESETS).toHaveLength(8)
    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id)
      await expect(appShell).toHaveAttribute('data-theme', preset.polarity)
      await waitForStableBox(toolbar)

      const layout = await readToolbarLayout(page)
      expectSingleRowToolbar(layout, {
        collapseLevel: '0',
        count: '已选 12',
        label: `${preset.name}（${preset.id}）多选`,
      })
      // 1366×768 + 面板展开：多选工具条最宽，任何预设下都放不进顶行两块控件之间 → 下移
      expectToolbarPlacement(layout, '顶行下方', `${preset.name}（${preset.id}）多选`)
    }
  })

  test('@F9.5 8 套主题预设下「更多」弹层紧贴工具条且互不重叠，文字对比度不低于 4.5:1', async ({
    page,
  }) => {
    test.slow()
    await page.setViewportSize({ width: 1200, height: 800 })
    await openSeededCanvasWorkspace(page, { document: seedTwelveShapes() })
    // 窄窗口下右侧面板默认收起（issue #153）：本用例要拖动面板调宽，先显式展开一次
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    const toolbar = page.getByTestId('selection-toolbar')
    const appShell = page.locator('.app-shell')

    await page.locator(`.canvas-frame svg g[data-element-id="${NODE_IDS[0]}"]`).click()
    await expect(page.locator('.selbar-count')).toHaveText('已选 1')
    await waitForStableBox(toolbar)
    // 面板拖到最宽后舞台约 432px：多选 12 个时收纳到第二级，弹层里同时有色板、排布、复制与操作日志
    const wideStageWidth = await readStageWidth(page)
    await dragRightPanelToWidest(page)
    const narrowStageWidth = await readStageWidth(page)
    expect(narrowStageWidth).toBeLessThan(wideStageWidth - 100)
    await page.keyboard.press('Control+a')
    await expect(page.locator('.selbar-count')).toHaveText('已选 12')
    await waitForStableBox(toolbar)

    expect(THEME_PRESETS).toHaveLength(8)
    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id)
      await expect(appShell).toHaveAttribute('data-theme', preset.polarity)
      await waitForStableBox(toolbar)

      const layout = await readToolbarLayout(page)
      const label = `${preset.name}（${preset.id}）`
      expectSingleRowToolbar(layout, { collapseLevel: '2', count: '已选 12', label })

      const popover = await openMoreMenu(page)
      // 弹层与菜单项同样换算到舞台内容坐标，和上面的工具条布局处于同一坐标系
      const { scrollport, boxes } = await toStageContentBoxes(
        page,
        '[data-testid="selection-more-popover"], [data-testid="selection-more-popover"] > [role="menuitem"]',
      )
      const popoverBox = boxes[0]!
      const itemBoxes = boxes.slice(1)
      // 弹层右缘与工具条右缘对齐，整体在工具条下方且落在舞台内
      expect(popoverBox.width, `${label}：弹层宽度`).toBeGreaterThan(0)
      expect(
        Math.abs(popoverBox.x + popoverBox.width - (layout.toolbar.x + layout.toolbar.width)),
        `${label}：弹层与工具条右缘对齐`,
      ).toBeLessThanOrEqual(1)
      expect(popoverBox.y, `${label}：弹层在工具条下方`).toBeGreaterThanOrEqual(
        layout.toolbar.y + layout.toolbar.height,
      )
      expectFullyInside(popoverBox, scrollport, 0.5, `${label}：弹层`)
      // 下移后的工具条连同弹层都落在顶行控件下方，不盖住缩放条 / 归因开关
      for (const control of layout.topRow) {
        expectDisjoint(popoverBox, control.box, `${label}：弹层与顶行控件 ${control.testId}`)
      }

      const items = popover.locator('[role="menuitem"]')
      await expect(items).toHaveCount(10)
      expect(itemBoxes).toHaveLength(10)
      for (let i = 0; i < itemBoxes.length; i += 1) {
        expectFullyInside(itemBoxes[i]!, popoverBox!, 0.5, `${label}：第 ${i + 1} 个菜单项`)
        for (let j = i + 1; j < itemBoxes.length; j += 1) {
          expectDisjoint(
            itemBoxes[i]!,
            itemBoxes[j]!,
            `${label}：第 ${i + 1} 与第 ${j + 1} 个菜单项`,
          )
        }
      }

      // 新增界面文字不小于 12px，且在每套预设下都清晰可读
      await expectMinVisibleFontSize(page, '[data-testid="selection-more-popover"]', 12)
      for (let index = 0; index < 10; index += 1) {
        await expectTextContrastAtLeast(items.nth(index), 4.5, {
          label: `${label}「更多」第 ${index + 1} 项`,
        })
      }

      // Esc 只收起弹层：选中保持、工具条不变
      await page.keyboard.press('Escape')
      await expect(popover).toHaveCount(0)
      await expect(page.locator('.selbar-count')).toHaveText('已选 12')
      expect((await readToolbarLayout(page)).collapseLevel).toBe('2')
    }
  })

  test('@F9.5 专注模式下让开左上角浮岛，舞台底部的缩放条不算顶行', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await openSeededCanvasWorkspace(page, { document: seedTwelveShapes() })
    const toolbar = page.getByTestId('selection-toolbar')
    const topRowIds = (layout: ToolbarLayout) => layout.topRow.map((control) => control.testId)
    const hud = page.getByTestId('zen-hud')

    await page.locator(`.canvas-frame svg g[data-element-id="${NODE_IDS[0]}"]`).click()
    await page.keyboard.press('Control+a')
    await expect(page.locator('.selbar-count')).toHaveText('已选 12')
    await setRightPanel(page, true)
    await waitForStableBox(toolbar)

    // 进入专注模式：左上角出现浮岛，缩放条移到舞台底部
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('canvas-more-zen-item').click()
    await expect(page.locator('.app-shell')).toHaveClass(/is-zen-mode/)
    await waitForStableBox(hud)
    await waitForStableBox(toolbar)

    // 1366 宽：工具条放得下 → 留在顶行（与浮岛同一高度带），底部的缩放条在它下方
    let layout = await readToolbarLayout(page)
    expect(topRowIds(layout)).toEqual(expect.arrayContaining(['zen-hud', 'viewport-bar']))
    expectSingleRowToolbar(layout, {
      collapseLevel: '0',
      count: '已选 12',
      label: '专注 1366 多选',
    })
    expectToolbarPlacement(layout, '顶行', '专注 1366 多选')
    const bottomZoomBar = layout.topRow.find((control) => control.testId === 'viewport-bar')!.box
    expect(bottomZoomBar.y, '专注模式下缩放条在舞台底部').toBeGreaterThan(layout.stage.height / 2)
    expect(
      Math.abs(layout.toolbar.x + layout.toolbar.width / 2 - layout.stage.width / 2),
      '专注 1366 多选：工具条仍按整个舞台居中',
    ).toBeLessThanOrEqual(1)

    // 缩到 1024 宽：工具条压到浮岛 → 下移到浮岛与归因开关下方；底部的缩放条不参与
    await page.setViewportSize({ width: 1024, height: 700 })
    await waitForStableBox(hud)
    await waitForStableBox(toolbar)
    layout = await readToolbarLayout(page)
    expectSingleRowToolbar(layout, {
      collapseLevel: '0',
      count: '已选 12',
      label: '专注 1024 多选',
    })
    expectToolbarPlacement(layout, '顶行下方', '专注 1024 多选')
    const hudBox = layout.topRow.find((control) => control.testId === 'zen-hud')!.box
    expect(layout.toolbar.y, '专注 1024 多选：下移到浮岛下方').toBeGreaterThanOrEqual(
      hudBox.y + hudBox.height + TOP_ROW_GAP_MIN - 0.5,
    )
    expect(
      Math.abs(layout.toolbar.x + layout.toolbar.width / 2 - layout.stage.width / 2),
      '专注 1024 多选：下移后仍按整个舞台居中',
    ).toBeLessThanOrEqual(1)

    // 放回 1366 宽：重新适配，回到顶行
    await page.setViewportSize({ width: 1366, height: 768 })
    await waitForStableBox(hud)
    await waitForStableBox(toolbar)
    expectToolbarPlacement(await readToolbarLayout(page), '顶行', '专注 1366 多选（缩放窗口后）')

    // 退出专注模式：浮岛消失、缩放条回到左上角；面板处于展开状态（舞台约 762px）→ 下移
    await page.getByTestId('exit-zen-mode-btn').click()
    await expect(page.locator('.app-shell')).not.toHaveClass(/is-zen-mode/)
    await expect(hud).toHaveCount(0)
    await expect(page.locator('.selbar-count')).toHaveText('已选 12')
    await waitForStableBox(toolbar)
    layout = await readToolbarLayout(page)
    expect(topRowIds(layout)).toEqual(
      expect.arrayContaining(['viewport-bar', 'attribution-legend']),
    )
    expectSingleRowToolbar(layout, {
      collapseLevel: '0',
      count: '已选 12',
      label: '退出专注模式 1366 多选',
    })
    expectToolbarPlacement(layout, '顶行下方', '退出专注模式 1366 多选')
  })
})
