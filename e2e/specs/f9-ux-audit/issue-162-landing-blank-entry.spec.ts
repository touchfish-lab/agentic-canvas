/**
 * issue #162 回归：起始页「空白画布」入口去重，输入框里只有一种「+」。
 * 1) 起始页只有一个空白画布入口（输入框下方的「从空白画布开始」），其上没有「+」；输入框内唯一的「+」是「添加上下文」；
 * 2) 1440×900 与 1366×768 下，三个示例胶囊与该入口各自不换行、互不重叠且完整落在视口内（浅色、深色外观各量一次）。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../../helpers/workbench'

const VIEWPORTS = [
  { label: '1440×900', width: 1440, height: 900 },
  { label: '1366×768', width: 1366, height: 768 },
] as const

/** 起始页三个示例胶囊的文案（本 issue 不改其内容） */
const SUGGESTIONS = ['生成示例流程图', '画一条产品发布时间线', '制作技术方案对比表']

/** 空白画布入口与「添加上下文」按钮的可访问名称 */
const BLANK_ENTRY_NAME = '从空白画布开始'
const ADD_CONTEXT_TEST_ID = 'composer-add-context-btn'

/** 「+」图标：一条竖线段与一条横线段组成的十字形路径（先竖后横或先横后竖），与具体坐标无关 */
const PLUS_PATH_PATTERN_SOURCES = [
  '^\\s*m\\s*[\\d.-]+[ ,]+[\\d.-]+\\s*v\\s*[\\d.-]+\\s*m\\s*[\\d.-]+[ ,]+[\\d.-]+\\s*h\\s*[\\d.-]+\\s*$',
  '^\\s*m\\s*[\\d.-]+[ ,]+[\\d.-]+\\s*h\\s*[\\d.-]+\\s*m\\s*[\\d.-]+[ ,]+[\\d.-]+\\s*v\\s*[\\d.-]+\\s*$',
] as const

interface PlusGlyphSummary {
  /** 范围内「+」的总数：文本里的半角 / 全角加号，加上十字形 SVG 路径 */
  readonly total: number
  /** 其中落在「添加上下文」按钮内部的个数 */
  readonly insideAddContext: number
}

/**
 * 统计范围内的「+」，并标明有多少个属于「添加上下文」按钮。
 * 图标按路径形状判定而不是比对固定坐标，换一套尺寸的同形「+」同样会被计入。
 */
function plusGlyphsIn(locator: Locator): Promise<PlusGlyphSummary> {
  return locator.evaluate((root, patternSources) => {
    const patterns = patternSources.map((source) => new RegExp(source, 'i'))
    const addButtonSelector = '[data-testid="composer-add-context-btn"]'
    // 范围可以就是「添加上下文」按钮自身，此时它在范围根上而不是后代里
    const addButton = root.matches(addButtonSelector) ? root : root.querySelector(addButtonSelector)
    const owners: Element[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      if (/[+＋]/.test(node.data)) owners.push(node.parentElement ?? (node as unknown as Element))
    }
    for (const path of Array.from(root.querySelectorAll('path'))) {
      const d = path.getAttribute('d') ?? ''
      if (patterns.some((pattern) => pattern.test(d))) owners.push(path)
    }
    const insideAddContext =
      addButton === null ? 0 : owners.filter((owner) => addButton.contains(owner)).length
    return { total: owners.length, insideAddContext }
  }, PLUS_PATH_PATTERN_SOURCES)
}

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

async function boxOf(locator: Locator, label: string): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, `${label} 应可见并具有包围盒`).not.toBeNull()
  return box!
}

/** 包围盒容差：亚像素舍入可能带来远小于 1px 的误差 */
const EPSILON = 0.5

function formatBox(box: Box): string {
  return `x=${box.x.toFixed(1)} y=${box.y.toFixed(1)} 宽=${box.width.toFixed(1)} 高=${box.height.toFixed(1)}`
}

/** 元素内的文本占用的行数：全部文本落在同一行时为 1 */
function textLineCount(locator: Locator): Promise<number> {
  return locator.evaluate((el) => {
    const lineTops = new Set<number>()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      if ((node.data ?? '').trim() === '') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of Array.from(range.getClientRects())) {
        lineTops.add(Math.round(rect.top))
      }
    }
    return lineTops.size
  })
}

/** 元素中心点命中的是否是它自己（或它的子元素），即没有被别的元素盖住 */
function hitAtCenter(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return hit !== null && el.contains(hit)
  })
}

/**
 * 断言三个示例胶囊与空白画布入口的排布：
 * - 各自文本只占一行；
 * - 三个胶囊在同一行从左到右依次排开，入口位于胶囊行下方，四者互不重叠；
 * - 四者完整落在起始页内容区与视口内，中心点都能命中自身。
 */
async function expectSuggestionsAndBlankEntryLayout(page: Page, label: string): Promise<void> {
  const landing = page.locator('main.landing')
  const chips = landing.locator('.landing-chip')
  const entry = landing.getByRole('button', { name: BLANK_ENTRY_NAME })
  await expect(chips).toHaveCount(3)
  await expect(chips).toHaveText(SUGGESTIONS)
  await expect(entry).toHaveText(BLANK_ENTRY_NAME)
  // 字体就绪后再量尺寸，避免仍在加载的回退字体让读数漂移
  await page.evaluate(() => document.fonts.ready)

  const targets = [
    { name: '示例胶囊「生成示例流程图」', locator: chips.nth(0) },
    { name: '示例胶囊「画一条产品发布时间线」', locator: chips.nth(1) },
    { name: '示例胶囊「制作技术方案对比表」', locator: chips.nth(2) },
    { name: '空白画布入口', locator: entry },
  ]
  const boxes = await Promise.all(targets.map((target) => boxOf(target.locator, target.name)))
  const readouts: string[] = []

  // 1. 各自不换行
  for (const [index, target] of targets.entries()) {
    const lines = await textLineCount(target.locator)
    expect(lines, `${label} · ${target.name} 的文本行数`).toBe(1)
    expect(await hitAtCenter(target.locator), `${label} · ${target.name} 中心点应命中自身`).toBe(
      true,
    )
    readouts.push(`${target.name}（${formatBox(boxes[index]!)}）`)
  }

  // 2. 三个示例胶囊在同一行，从左到右依次排开，彼此留有间距
  const [firstChip, secondChip, thirdChip, blankEntry] = boxes as [Box, Box, Box, Box]
  for (const chip of [secondChip, thirdChip]) {
    expect(Math.abs(chip.y - firstChip.y), `${label} · 示例胶囊应在同一行`).toBeLessThanOrEqual(
      EPSILON,
    )
  }
  for (const [left, right] of [
    [firstChip, secondChip],
    [secondChip, thirdChip],
  ] as const) {
    const gap = right.x - (left.x + left.width)
    expect(gap, `${label} · 相邻示例胶囊不应重叠`).toBeGreaterThanOrEqual(-EPSILON)
  }

  // 3. 空白画布入口在胶囊行下方，与三个胶囊都不重叠
  const chipRowBottom = Math.max(
    firstChip.y + firstChip.height,
    secondChip.y + secondChip.height,
    thirdChip.y + thirdChip.height,
  )
  const verticalGap = blankEntry.y - chipRowBottom
  expect(verticalGap, `${label} · 空白画布入口应在示例胶囊下方且不重叠`).toBeGreaterThanOrEqual(
    -EPSILON,
  )

  // 4. 四者完整落在起始页内容区与视口内（起始页容器裁切溢出，越界即不可见）
  const [landingBox, contentBox] = await Promise.all([
    boxOf(landing, '起始页'),
    boxOf(landing.locator('.landing-content'), '起始页内容区'),
  ])
  const viewport = page.viewportSize()
  expect(viewport).not.toBeNull()
  const viewportBox = { x: 0, y: 0, width: viewport!.width, height: viewport!.height }
  for (const [index, target] of targets.entries()) {
    const box = boxes[index]!
    for (const [bounds, boundsName] of [
      [contentBox, '起始页内容区'],
      [landingBox, '起始页'],
      [viewportBox, '视口'],
    ] as const) {
      expect(box.x, `${label} · ${target.name} 左边缘应在${boundsName}内`).toBeGreaterThanOrEqual(
        bounds.x - EPSILON,
      )
      expect(box.y, `${label} · ${target.name} 顶边应在${boundsName}内`).toBeGreaterThanOrEqual(
        bounds.y - EPSILON,
      )
      expect(
        box.x + box.width,
        `${label} · ${target.name} 右边缘应在${boundsName}内`,
      ).toBeLessThanOrEqual(bounds.x + bounds.width + EPSILON)
      expect(
        box.y + box.height,
        `${label} · ${target.name} 底边应在${boundsName}内`,
      ).toBeLessThanOrEqual(bounds.y + bounds.height + EPSILON)
    }
  }

  // 实测值写入用例注释，随 HTML 报告留档备查
  test.info().annotations.push({
    type: 'layout',
    description: `${label}：${readouts.join('；')}；胶囊行到底部入口的间距 ${verticalGap.toFixed(1)}px`,
  })
}

test.describe('F9 体验巡查修复回归 · issue #162 起始页空白画布入口去重', () => {
  test('@F9.20 起始页只有一个空白画布入口且不带「+」，输入框内唯一的「+」是「添加上下文」', async ({
    page,
  }) => {
    await page.goto('/')
    const landing = page.locator('main.landing')
    await expect(landing).toBeVisible()
    const prompt = landing.locator('.landing-prompt')
    const addContextButton = prompt.getByTestId(ADD_CONTEXT_TEST_ID)

    // 1. 「空白画布」入口只有输入框下方的「从空白画布开始」一个，输入框内带「+」的磁贴已移除
    await expect(landing.getByRole('button', { name: /空白画布/ })).toHaveCount(1)
    const blankEntry = landing.getByRole('button', { name: BLANK_ENTRY_NAME })
    await expect(blankEntry).toBeVisible()
    await expect(blankEntry).toHaveText(BLANK_ENTRY_NAME)
    await expect(page.getByRole('button', { name: '新建空白画布' })).toHaveCount(0)
    await expect(page.locator('.landing-attach')).toHaveCount(0)
    // 入口位于输入框之外，里面只有文字与右箭头
    await expect(prompt).not.toContainText(BLANK_ENTRY_NAME)
    await expect(blankEntry.locator('svg')).toHaveCount(1)
    expect(await plusGlyphsIn(blankEntry)).toEqual({ total: 0, insideAddContext: 0 })

    // 2. 输入框内只有一个「+」，并且落在「添加上下文」按钮里
    await expect(addContextButton).toBeVisible()
    await expect(addContextButton).toHaveAttribute('aria-label', '添加上下文')
    // 判定口径自检：「添加上下文」按钮自身确实被识别为带「+」
    expect(await plusGlyphsIn(addContextButton)).toEqual({ total: 1, insideAddContext: 1 })
    expect(await plusGlyphsIn(prompt)).toEqual({ total: 1, insideAddContext: 1 })
    // 示例胶囊、空白画布入口等输入框之外的位置同样没有「+」
    expect(await plusGlyphsIn(landing)).toEqual({ total: 1, insideAddContext: 1 })

    // 3. 行为结果：公共入口经由这个唯一的按钮进入空白画布工作区（零元素的画布，起始页卸载）
    await openBlankCanvasWorkspace(page)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(landing).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
  })

  for (const viewport of VIEWPORTS) {
    test(`@F9.20 ${viewport.label} 下三个示例胶囊与空白画布入口不换行、不重叠`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const appShell = page.locator('.app-shell')

      // 1. 浅色外观（默认跟随系统）
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/')
      await expect(appShell).toHaveAttribute('data-theme', 'light')
      await expectSuggestionsAndBlankEntryLayout(page, `${viewport.label} 浅色`)

      // 2. 深色外观：空白画布入口带内边距与圆角，尺寸不同，再量一次
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.reload()
      await expect(appShell).toHaveAttribute('data-theme', 'dark')
      await expectSuggestionsAndBlankEntryLayout(page, `${viewport.label} 深色`)
    })
  }
})
