/**
 * issue #156 · 命令面板不支持上下键选择，回车只能执行第一项（真机回归，功能点 F9.14）
 *
 * 锁定的用户可见行为：
 * 1. Ctrl+K 打开后默认高亮第一项；ArrowUp / ArrowDown 循环移动高亮，高亮项始终滚动到可见；
 *    键盘选到「进入专注无界模式」回车即进入专注模式，再执行一次退出；
 * 2. 查询无结果时回车无动作，面板背后的画布不变；查询变化后高亮回到第一项，回车执行第一条匹配结果；
 * 3. 鼠标悬停某项时高亮随之切换，移开后方向键从悬停项继续；指针静止时，列表滚动后条目移到指针下方、
 *    或浏览器补发坐标不变的鼠标事件，都不改变高亮；面板打开时指针恰好停在列表上也保持默认高亮第一项；
 * 4. Esc、点击遮罩、再按一次 Ctrl+K 关闭后焦点回到打开前的元素；执行命令而关闭时不把焦点拉回；
 * 5. 有快捷键的命令在行尾显示快捷键，与帮助面板同一口径（Windows：Ctrl+Shift+F / ?；macOS：⇧⌘F / ?）；
 * 6. 8 套主题预设下高亮项的文字与描边对比度不低于 3:1，高亮项带 aria-selected。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { THEME_PRESETS } from '../../../src/app/themePresets'
import { expectTextContrastAtLeast, switchThemePreset } from '../../helpers/a11y'
import { ensureRightDrawerOpen, openBlankCanvasWorkspace } from '../../helpers/workbench'

const palette = (page: Page) => page.getByTestId('command-palette')
const searchInput = (page: Page) => page.getByTestId('command-palette-input')
const items = (page: Page) => palette(page).getByTestId('command-item')
const highlighted = (page: Page) => palette(page).locator('.command-item[aria-selected="true"]')
const helpDialog = (page: Page) => page.getByTestId('shortcuts-help-dialog')
const shapes = (page: Page) => page.locator('.canvas-frame svg g[data-element-id]')

/** 不带查询时面板显示的条数：11 条命令加前 3 套主题 */
const DEFAULT_ITEM_COUNT = 14
/** 「进入 / 退出专注无界模式」在默认列表里的序号（从 0 起），「查看快捷键」紧随其后 */
const ZEN_ITEM_INDEX = 8
const HELP_ITEM_INDEX = 9

async function pressMany(page: Page, key: string, times: number): Promise<void> {
  for (let step = 0; step < times; step += 1) await page.keyboard.press(key)
}

/** 打开面板并等到输入框获得焦点 */
async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press('Control+k')
  await expect(palette(page)).toBeVisible()
  await expect(searchInput(page)).toBeFocused()
}

/** 等画布入场过渡结束：过渡期间（位移 + 缩放）元素的屏幕位置还在变化，不能用来做前后对比 */
async function waitForCanvasReveal(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      Array.from(document.querySelectorAll('.canvas-reveal')).flatMap((node) =>
        node.getAnimations().map((animation) => animation.finished),
      ),
    ),
  )
}

/** 断言某个条目完整落在结果列表的可见范围内 */
async function expectInsideList(page: Page, item: Locator, label: string): Promise<void> {
  const [itemBox, listBox] = await Promise.all([
    item.boundingBox(),
    palette(page).getByTestId('command-palette-list').boundingBox(),
  ])
  expect(itemBox, `${label} 应参与布局`).not.toBeNull()
  expect(listBox, '结果列表应参与布局').not.toBeNull()
  expect(itemBox!.y, `${label} 顶部应在列表可见范围内`).toBeGreaterThanOrEqual(listBox!.y)
  expect(itemBox!.y + itemBox!.height, `${label} 底部应在列表可见范围内`).toBeLessThanOrEqual(
    listBox!.y + listBox!.height,
  )
}

/** 视口坐标处命中的条目序号；不在任何条目上时为 -1 */
function itemIndexAt(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(
    ([px, py]) => {
      const hit = document.elementFromPoint(px, py)
      const item = hit?.closest('.command-item') ?? null
      return item ? Array.from(document.querySelectorAll('.command-item')).indexOf(item) : -1
    },
    [x, y],
  )
}

/** 模拟浏览器在静止的指针下方补发的鼠标事件：坐标与指针当前位置完全相同 */
function dispatchStationaryMouseEvents(page: Page, x: number, y: number): Promise<void> {
  return page.evaluate(
    ([px, py]) => {
      const target = document.elementFromPoint(px, py)
      for (const type of ['mousemove', 'mouseover']) {
        target?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: px, clientY: py }))
      }
    },
    [x, y],
  )
}

/**
 * 高亮描边与面板底色的对比度。
 * 公式与 `e2e/helpers/a11y.ts` 一致（WCAG 2.x 相对亮度）；那里只度量文字与其底色，
 * 这里补充度量「两种颜色之间」，用于非文字对比度（高亮状态本身要看得出来）。
 */
function highlightEdgeContrast(item: Locator): Promise<number> {
  return item.evaluate((node) => {
    type Rgba = [number, number, number, number]
    const parse = (color: string): Rgba | null => {
      const match = /^rgba?\(([^)]+)\)$/.exec(color.trim())
      if (!match) return null
      const parts = match[1]!
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number)
      if (parts.length < 3 || !parts.every((part) => Number.isFinite(part))) return null
      return [parts[0]!, parts[1]!, parts[2]!, parts.length > 3 ? parts[3]! : 1]
    }
    const blend = (top: Rgba, bottom: Rgba): Rgba => {
      const alpha = top[3] + bottom[3] * (1 - top[3])
      if (alpha === 0) return [0, 0, 0, 0]
      const mix = (index: number) =>
        (top[index]! * top[3] + bottom[index]! * bottom[3] * (1 - top[3])) / alpha
      return [mix(0), mix(1), mix(2), alpha]
    }
    const channel = (value: number) => {
      const s = value / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    const luminance = (color: Rgba) =>
      0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])

    const dialog = node.closest('.command-dialog')
    const edge = parse(/rgba?\([^)]+\)/.exec(getComputedStyle(node).boxShadow)?.[0] ?? '')
    const surface = dialog === null ? null : parse(getComputedStyle(dialog).backgroundColor)
    if (edge === null || surface === null) return 0
    const white: Rgba = [255, 255, 255, 1]
    const a = luminance(blend(edge, surface))
    const b = luminance(blend(surface, white))
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  })
}

test.describe('命令面板键盘导航（issue #156）', () => {
  test('@F9.14 Ctrl+K 打开后默认高亮第一项，方向键循环并把高亮项滚动到可见，键盘执行「进入专注无界模式」', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    const appShell = page.locator('.app-shell')
    await expect(appShell).not.toHaveClass(/is-zen-mode/)

    await openPalette(page)

    // 结构与默认高亮：输入框是 combobox，列表是 listbox，恰好第一项 aria-selected
    await expect(items(page)).toHaveCount(DEFAULT_ITEM_COUNT)
    await expect(palette(page).getByRole('option')).toHaveCount(DEFAULT_ITEM_COUNT)
    await expect(searchInput(page)).toHaveAttribute('role', 'combobox')
    await expect(searchInput(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(palette(page).getByTestId('command-palette-list')).toHaveAttribute(
      'role',
      'listbox',
    )
    await expect(highlighted(page)).toHaveCount(1)
    const firstId = await items(page).nth(0).getAttribute('id')
    await expect(items(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(items(page).nth(1)).toHaveAttribute('aria-selected', 'false')
    await expect(searchInput(page)).toHaveAttribute('aria-activedescendant', firstId!)
    await expectInsideList(page, items(page).nth(0), '默认高亮的第一项')

    // ArrowUp 越过开头循环到末项，末项被滚动到可见，列表随之滚动
    await page.keyboard.press('ArrowUp')
    await expect(items(page).nth(DEFAULT_ITEM_COUNT - 1)).toHaveAttribute('aria-selected', 'true')
    await expect(highlighted(page)).toHaveCount(1)
    await expect(searchInput(page)).toHaveAttribute(
      'aria-activedescendant',
      (await items(page)
        .nth(DEFAULT_ITEM_COUNT - 1)
        .getAttribute('id'))!,
    )
    await expectInsideList(page, items(page).nth(DEFAULT_ITEM_COUNT - 1), '循环到的末项')
    const listScrollTop = await palette(page)
      .getByTestId('command-palette-list')
      .evaluate((node) => node.scrollTop)
    expect(listScrollTop).toBeGreaterThan(0)
    // 第一项已被滚出列表可见范围
    const firstBox = (await items(page).nth(0).boundingBox())!
    const listBox = (await palette(page).getByTestId('command-palette-list').boundingBox())!
    expect(firstBox.y + firstBox.height).toBeLessThanOrEqual(listBox.y)

    // ArrowDown 越过末尾回到第一项，列表滚回顶部
    await page.keyboard.press('ArrowDown')
    await expect(items(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect
      .poll(() =>
        palette(page)
          .getByTestId('command-palette-list')
          .evaluate((node) => node.scrollTop),
      )
      .toBe(0)

    // ArrowDown ×9 选到「进入专注无界模式」：只移动高亮，不执行命令
    await pressMany(page, 'ArrowDown', ZEN_ITEM_INDEX)
    await expect(highlighted(page).locator('.command-item-label')).toHaveText('进入专注无界模式')
    await expect(highlighted(page)).toHaveCount(1)
    await expectInsideList(page, highlighted(page), '键盘选到的「进入专注无界模式」')
    await expect(appShell).not.toHaveClass(/is-zen-mode/)

    // Enter 执行高亮项：进入专注模式
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(appShell).toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('exit-zen-mode-btn')).toBeVisible()

    // 再执行一次退出专注模式
    await openPalette(page)
    await expect(items(page)).toHaveCount(DEFAULT_ITEM_COUNT)
    await expect(items(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await pressMany(page, 'ArrowDown', ZEN_ITEM_INDEX)
    await expect(highlighted(page).locator('.command-item-label')).toHaveText('退出专注无界模式')
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(appShell).not.toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
  })

  test('@F9.14 查询无结果时回车无动作且画布不变，查询变化后高亮回到第一项并执行第一条匹配结果', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await waitForCanvasReveal(page)
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(shapes(page)).toHaveCount(1)
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()
    const shapeBoxBefore = (await shapes(page).first().boundingBox())!

    await openPalette(page)
    await searchInput(page).fill('没有这条命令zzz')
    await expect(palette(page).locator('.command-empty')).toHaveText('未找到匹配的命令或元素')
    await expect(palette(page).getByRole('option')).toHaveCount(0)
    await expect(searchInput(page)).toHaveAttribute('aria-expanded', 'false')
    expect(await searchInput(page).getAttribute('aria-activedescendant')).toBeNull()

    for (const key of ['ArrowDown', 'ArrowUp', 'Enter']) await page.keyboard.press(key)
    await expect(palette(page)).toBeVisible()
    await expect(palette(page).locator('.command-empty')).toHaveText('未找到匹配的命令或元素')
    // 没有任何命令被执行：画布元素、右侧协作舱都保持原样
    await expect(shapes(page)).toHaveCount(1)
    expect((await shapes(page).first().boundingBox())!).toEqual(shapeBoxBefore)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
    await expect(page.getByTestId('audit-timeline')).toHaveCount(0)

    // 查询「导出」命中 3 条：ArrowDown 后第二项高亮；改查「协作」后高亮回到第一项（不再有旧体检命令）
    await searchInput(page).fill('体检')
    await expect(items(page)).toHaveCount(0)

    await searchInput(page).fill('导出')
    await expect(items(page)).toHaveCount(3)
    await expect(items(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(items(page).nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(highlighted(page)).toHaveCount(1)

    await searchInput(page).fill('协作')
    await expect(items(page)).toHaveCount(1)
    await expect(highlighted(page).locator('.command-item-label')).toHaveText('打开协作与房间分享')
    await expect(searchInput(page)).toHaveAttribute(
      'aria-activedescendant',
      (await items(page).nth(0).getAttribute('id'))!,
    )
    // 回车执行第一条匹配结果：协作浮层打开，画布元素未动
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(page.getByTestId('collab-popover')).toBeVisible()
    await expect(shapes(page)).toHaveCount(1)
    expect((await shapes(page).first().boundingBox())!).toEqual(shapeBoxBefore)
  })

  test('@F9.14 鼠标悬停某项时高亮随之切换，移开后方向键从悬停项继续；指针静止时列表滚动与补发的鼠标事件不抢高亮', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await openPalette(page)
    await expect(items(page)).toHaveCount(DEFAULT_ITEM_COUNT)

    // 指针真实移到第三项上：高亮跟过去
    const thirdBox = (await items(page).nth(2).boundingBox())!
    const rest = { x: thirdBox.x + 60, y: thirdBox.y + thirdBox.height / 2 }
    await page.mouse.move(rest.x, rest.y, { steps: 3 })
    await expect(items(page).nth(2)).toHaveAttribute('aria-selected', 'true')
    await expect(highlighted(page)).toHaveCount(1)
    await expect(searchInput(page)).toHaveAttribute(
      'aria-activedescendant',
      (await items(page).nth(2).getAttribute('id'))!,
    )
    await expect(searchInput(page)).toBeFocused()

    // 指针水平移出面板（途中不经过别的条目）：高亮留在悬停项上
    await page.mouse.move(10, rest.y, { steps: 3 })
    await expect(items(page).nth(2)).toHaveAttribute('aria-selected', 'true')
    await page.waitForTimeout(150)
    await expect(items(page).nth(2)).toHaveAttribute('aria-selected', 'true')

    // 方向键从悬停项继续
    await page.keyboard.press('ArrowDown')
    await expect(items(page).nth(3)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(items(page).nth(1)).toHaveAttribute('aria-selected', 'true')

    // 指针停回第三项，方向键把高亮一路移到末项：列表滚动，原指针位置换成别的条目，高亮不被抢走
    await page.mouse.move(rest.x, rest.y, { steps: 3 })
    await expect(items(page).nth(2)).toHaveAttribute('aria-selected', 'true')
    await pressMany(page, 'ArrowDown', DEFAULT_ITEM_COUNT - 1 - 2)
    await expect(items(page).nth(DEFAULT_ITEM_COUNT - 1)).toHaveAttribute('aria-selected', 'true')
    // 给浏览器补发鼠标事件留出时间，再手动补发一次坐标不变的 mousemove / mouseover
    await page.waitForTimeout(250)
    await dispatchStationaryMouseEvents(page, rest.x, rest.y)
    await page.waitForTimeout(100)
    await expect(items(page).nth(DEFAULT_ITEM_COUNT - 1)).toHaveAttribute('aria-selected', 'true')
    await expect(highlighted(page)).toHaveCount(1)
    expect(await itemIndexAt(page, rest.x, rest.y)).not.toBe(DEFAULT_ITEM_COUNT - 1)

    // 指针真的移动了：高亮跟到指针所在的条目
    const hoveredIndex = await itemIndexAt(page, rest.x + 2, rest.y + 2)
    expect(hoveredIndex).toBeGreaterThanOrEqual(0)
    await page.mouse.move(rest.x + 2, rest.y + 2)
    await expect(items(page).nth(hoveredIndex)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)

    // 面板打开时指针恰好停在列表上：保持默认高亮第一项，补发坐标不变的鼠标事件也不变
    await page.mouse.move(rest.x, rest.y, { steps: 3 })
    await openPalette(page)
    await page.waitForTimeout(250)
    await dispatchStationaryMouseEvents(page, rest.x, rest.y)
    await expect(items(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await expect(highlighted(page)).toHaveCount(1)
    // 指针真的移动后才把高亮跟过去
    const restingIndex = await itemIndexAt(page, rest.x + 3, rest.y + 3)
    expect(restingIndex).toBeGreaterThanOrEqual(0)
    await page.mouse.move(rest.x + 3, rest.y + 3)
    await expect(items(page).nth(restingIndex)).toHaveAttribute('aria-selected', 'true')
  })

  test('@F9.14 Esc、点击遮罩与再按一次 Ctrl+K 关闭后焦点回到打开前的元素；执行命令而关闭时不把焦点拉回', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const agentInput = page.locator('textarea[data-agent-input]')
    const paletteButton = page.getByTestId('command-palette-btn')
    const sidebarSearch = page.locator('.sidebar-search-btn')

    // 打开前焦点在指令输入框内
    await agentInput.click()
    await expect(agentInput).toBeFocused()
    await openPalette(page)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await expect(agentInput).toBeFocused()
    await expect(agentInput).toHaveValue('')

    // 经顶栏按钮打开，Esc 关闭
    await paletteButton.click()
    await expect(searchInput(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await expect(paletteButton).toBeFocused()

    // 经侧栏搜索按钮打开，Esc 关闭
    await sidebarSearch.click()
    await expect(searchInput(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await expect(sidebarSearch).toBeFocused()

    // 再按一次 Ctrl+K 关闭（入口开关）
    await paletteButton.click()
    await expect(searchInput(page)).toBeFocused()
    await page.keyboard.press('Control+k')
    await expect(palette(page)).toHaveCount(0)
    await expect(paletteButton).toBeFocused()

    // 点击遮罩空白处关闭
    await page.keyboard.press('Control+k')
    await expect(searchInput(page)).toBeFocused()
    await page.mouse.click(20, 20)
    await expect(palette(page)).toHaveCount(0)
    await expect(paletteButton).toBeFocused()

    // 执行命令而关闭：焦点去向由命令决定，不被拉回打开前的输入框
    // （执行「切换至深色 / 浅色主题」：命令生效，指令输入框仍在页面上，但焦点没有被塞回去）
    const themeBefore = await page.locator('.app-shell').getAttribute('data-theme')
    await agentInput.click()
    await expect(agentInput).toBeFocused()
    await openPalette(page)
    await pressMany(page, 'ArrowDown', 3)
    await expect(highlighted(page).locator('.command-item-label')).toHaveText(
      /^切换至(浅色|深色)主题$/,
    )
    await page.keyboard.press('Enter')
    await expect(palette(page)).toHaveCount(0)
    await expect(page.locator('.app-shell')).not.toHaveAttribute('data-theme', themeBefore!)
    await expect(agentInput).toBeVisible()
    await expect(agentInput).not.toBeFocused()
  })

  test('@F9.14 有快捷键的命令在行尾显示快捷键，与帮助面板同一口径（Windows 键位）', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await openPalette(page)

    // 每行的最后一个节点:带快捷键的两行以徽标收尾,其余行不是徽标
    const rows = await items(page).evaluateAll((nodes) =>
      nodes.map((node) => ({
        label: node.querySelector('.command-item-label')?.textContent ?? '',
        lastText: node.lastElementChild?.textContent ?? '',
        lastIsBadge: node.lastElementChild?.classList.contains('command-item-shortcut') ?? false,
        tag: node.querySelector('kbd.command-item-shortcut')?.tagName ?? '',
      })),
    )
    expect(rows.filter((row) => row.lastIsBadge)).toEqual([
      { label: '进入专注无界模式', lastText: 'Ctrl+Shift+F', lastIsBadge: true, tag: 'KBD' },
      { label: '查看快捷键', lastText: '?', lastIsBadge: true, tag: 'KBD' },
    ])
    expect(rows.filter((row) => !row.lastIsBadge).map((row) => row.label)).toContain('新建画布')

    // 徽标字号不小于 12px
    const badgeSizes = await palette(page)
      .locator('.command-item-shortcut')
      .evaluateAll((nodes) =>
        nodes.map((node) => Number.parseFloat(getComputedStyle(node).fontSize)),
      )
    expect(badgeSizes).toHaveLength(2)
    expect(Math.min(...badgeSizes)).toBeGreaterThanOrEqual(12)

    // 用键盘执行「查看快捷键」：帮助面板打开，对应两行的写法与命令面板一致
    await pressMany(page, 'ArrowDown', HELP_ITEM_INDEX)
    await expect(highlighted(page).locator('.command-item-label')).toHaveText('查看快捷键')
    await page.keyboard.press('Enter')
    await expect(helpDialog(page)).toBeVisible()
    await expect(palette(page)).toHaveCount(0)
    await expect(
      helpDialog(page).locator('tbody tr', { hasText: '切换专注模式' }).locator('kbd'),
    ).toHaveText(['Ctrl+Shift+F'])
    await expect(
      helpDialog(page).locator('tbody tr', { hasText: '查看快捷键' }).locator('kbd'),
    ).toHaveText(['?'])
  })

  test('@F9.14 平台信号为 macOS 时行尾快捷键显示为 ⇧⌘F，同样与帮助面板一致', async ({ page }) => {
    await page.addInitScript(() => {
      const define = (name: string, value: unknown) => {
        Object.defineProperty(Navigator.prototype, name, {
          configurable: true,
          get: () => value,
        })
      }
      define('platform', 'MacIntel')
      define('userAgentData', { platform: 'macOS' })
    })
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await openPalette(page)

    await expect(items(page)).toHaveCount(DEFAULT_ITEM_COUNT)
    await expect(items(page).nth(ZEN_ITEM_INDEX).locator('.command-item-label')).toHaveText(
      '进入专注无界模式',
    )
    await expect(items(page).nth(ZEN_ITEM_INDEX).locator('.command-item-shortcut')).toHaveText(
      '⇧⌘F',
    )
    await expect(items(page).nth(HELP_ITEM_INDEX).locator('.command-item-shortcut')).toHaveText('?')
    await expect(palette(page).locator('.command-item-shortcut')).toHaveCount(2)
    await expect(palette(page)).not.toContainText('Ctrl')

    await pressMany(page, 'ArrowDown', HELP_ITEM_INDEX)
    await page.keyboard.press('Enter')
    await expect(helpDialog(page)).toBeVisible()
    await expect(
      helpDialog(page).locator('tbody tr', { hasText: '切换专注模式' }).locator('kbd'),
    ).toHaveText(['⇧⌘F'])
    await expect(
      helpDialog(page).locator('tbody tr', { hasText: '查看快捷键' }).locator('kbd'),
    ).toHaveText(['?'])
  })

  test('@F9.14 8 套主题预设下高亮项的文字与描边对比度不低于 3:1，且带 aria-selected', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    const minimum: Record<string, number> = {}

    for (const preset of THEME_PRESETS) {
      await switchThemePreset(page, preset.id)
      await openPalette(page)
      const tag = preset.name

      // 默认高亮的第一项：名称、归类标签、归类说明
      await expect(highlighted(page)).toHaveAttribute('aria-selected', 'true')
      await expect(highlighted(page)).toHaveCount(1)
      const label = (
        await expectTextContrastAtLeast(highlighted(page).locator('.command-item-label'), 3, {
          label: `${tag} 高亮项名称`,
        })
      ).ratio
      const groupTag = (
        await expectTextContrastAtLeast(highlighted(page).locator('.command-group-tag'), 3, {
          label: `${tag} 高亮项归类标签`,
        })
      ).ratio
      const hint = (
        await expectTextContrastAtLeast(highlighted(page).locator('.command-item-hint'), 3, {
          label: `${tag} 高亮项归类说明`,
        })
      ).ratio
      // 高亮描边与面板底色：高亮状态本身要看得出来
      const edge = await highlightEdgeContrast(highlighted(page))
      expect(edge, `${tag} 高亮描边与面板底色对比度`).toBeGreaterThanOrEqual(3)

      // 带快捷键徽标的高亮项：名称与徽标
      await pressMany(page, 'ArrowDown', ZEN_ITEM_INDEX)
      await expect(highlighted(page).locator('.command-item-label')).toHaveText('进入专注无界模式')
      const zenLabel = (
        await expectTextContrastAtLeast(highlighted(page).locator('.command-item-label'), 3, {
          label: `${tag} 高亮的专注模式名称`,
        })
      ).ratio
      const badge = (
        await expectTextContrastAtLeast(highlighted(page).locator('.command-item-shortcut'), 3, {
          label: `${tag} 高亮的快捷键徽标`,
        })
      ).ratio
      minimum[tag] = Math.min(label, groupTag, hint, edge, zenLabel, badge)

      await page.keyboard.press('Escape')
      await expect(palette(page)).toHaveCount(0)
    }

    expect(Object.keys(minimum)).toHaveLength(THEME_PRESETS.length)
    expect(Math.min(...Object.values(minimum))).toBeGreaterThanOrEqual(3)
  })
})
