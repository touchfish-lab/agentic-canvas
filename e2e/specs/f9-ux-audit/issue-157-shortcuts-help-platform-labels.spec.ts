/**
 * issue #157 · 快捷键无处可学、Windows 上显示 ⌘、Ctrl+S 弹出浏览器保存对话框（真机回归，功能点 F9.15）
 *
 * 锁定的用户可见行为：
 * 1. Windows 键位下侧栏搜索按钮显示 Ctrl+K、界面不出现 ⌘；侧栏、顶栏悬停提示、命令面板与帮助面板四处一致；
 * 2. 按 ? 打开快捷键帮助面板：按「画布 / 全局 / 对话输入」分组列出逐条核实过的清单，
 *    文字可读（对比度、字号），Tab 留在面板内，Esc 关闭并把焦点还给顶栏「?」按钮；
 * 3. 帮助面板打开期间画布快捷键不作用于背后的画布；命令面板「查看快捷键」同样能打开面板；
 * 4. 按 Ctrl+S 不弹出浏览器保存对话框：同一按键事件在派发结束后的 defaultPrevented 为真，
 *    页面地址不变、没有导航，并出现「已自动保存」轻提示；
 * 5. 首次进入工作台出现一次指向帮助入口的提示，关闭后刷新不再出现；
 * 6. 把平台信号改写为 macOS 后，界面切换为 ⌘ / ⇧ 键位，Cmd+S 同样被拦截。
 */

import { expect, test, type Page } from '@playwright/test'
import { expectMinVisibleFontSize, expectTextContrastAtLeast } from '../../helpers/a11y'
import { openBlankCanvasWorkspace, openThemePicker } from '../../helpers/workbench'

const DOC_STORAGE_KEY = 'ac::canvas::agentic_canvas_doc'
const HINT_SEEN_KEY = 'ac::app::shortcuts-hint::v1'

const helpDialog = (page: Page) => page.getByTestId('shortcuts-help-dialog')
const helpButton = (page: Page) => page.getByTestId('shortcuts-help-btn')
const shapes = (page: Page) => page.locator('.canvas-frame svg g[data-element-id]')

/** Windows / Linux 键位下面板里全部按键徽标（按分组顺序） */
const WINDOWS_KEYS = {
  canvas: [
    'V',
    'H',
    'Space',
    'Ctrl+滚轮',
    'Shift+点击',
    'Alt',
    'Ctrl+A',
    '方向键',
    'Shift+方向键',
    'Ctrl+C',
    'Ctrl+V',
    'Ctrl+D',
    'Delete',
    'Esc',
  ],
  global: ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+K', 'Ctrl+,', 'Ctrl+Shift+F', 'Ctrl+S', '?'],
  agent: ['Enter', 'Shift+Enter'],
}

/** macOS 键位下对应的按键徽标 */
const MAC_KEYS = {
  global: ['⌘Z', '⇧⌘Z', '⌘K', '⌘,', '⇧⌘F', '⌘S', '?'],
}

async function groupKeyLabels(page: Page, groupId: 'canvas' | 'global' | 'agent') {
  return page.getByTestId(`shortcuts-group-${groupId}`).locator('kbd').allTextContents()
}

/** 某个分组里全部操作说明（按渲染顺序） */
async function groupActions(page: Page, groupId: 'canvas' | 'global' | 'agent') {
  return page.getByTestId(`shortcuts-group-${groupId}`).locator('tbody th').allTextContents()
}

/** 与快捷键相关的可观察状态：落盘文档、画布元素、选中态、选中工具条与创作工具 */
async function readShortcutState(page: Page) {
  return page.evaluate((docKey) => {
    const nodes = Array.from(
      document.querySelectorAll<SVGGElement>('.canvas-frame svg g[data-element-id]'),
    )
    return {
      doc: window.localStorage.getItem(docKey),
      elementIds: nodes.map((node) => node.getAttribute('data-element-id')),
      highlightedIds: nodes
        .filter((node) => node.getAttribute('data-highlighted') === 'true')
        .map((node) => node.getAttribute('data-element-id')),
      selectionToolbar: document.querySelector('[data-testid="selection-toolbar"]') !== null,
      panMode: document
        .querySelector('button[aria-label="平移模式"]')
        ?.getAttribute('aria-pressed'),
      panReady: document.querySelector('.canvas-stage')?.classList.contains('is-pan-ready'),
      commandPalette: document.querySelector('[data-testid="command-palette"]') !== null,
    }
  }, DOC_STORAGE_KEY)
}

/** 当前获得焦点的元素的 data-testid */
function focusedTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)
}

/** 两个矩形是否重叠 */
function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/**
 * 记录「带修饰键的 S / G」按键在派发结束后的 defaultPrevented。
 * 应用是否阻止默认行为与监听器的注册顺序无关：这里在按键事件之后另起一个任务再读取事件的最终状态。
 */
async function installSaveKeyProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as { __saveKeyProbe: unknown }
    scope.__saveKeyProbe = []
    window.addEventListener(
      'keydown',
      (event) => {
        if (!(event.ctrlKey || event.metaKey)) return
        const key = event.key.toLowerCase()
        if (key !== 's' && key !== 'g') return
        const record = { key, defaultPrevented: false }
        ;(scope.__saveKeyProbe as (typeof record)[]).push(record)
        window.setTimeout(() => {
          record.defaultPrevented = event.defaultPrevented
        }, 0)
      },
      true,
    )
  })
}

function readSaveKeyProbe(page: Page): Promise<{ key: string; defaultPrevented: boolean }[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __saveKeyProbe: { key: string; defaultPrevented: boolean }[] })
        .__saveKeyProbe,
  )
}

/** 断言帮助面板里的文字在当前主题下可读：对比度不低于 4.5，字号不小于 12px、表体不小于 14px */
async function expectHelpPanelReadable(page: Page, theme: string) {
  const dialog = helpDialog(page)
  // 遮罩和内容独立淡入。首帧已有布局尺寸，但任一层透明时字号采样仍会跳过整张表。
  await expect(page.locator('.shortcuts-backdrop')).toHaveCSS('opacity', '1')
  await expect(dialog).toHaveCSS('opacity', '1')
  await expectTextContrastAtLeast(dialog.locator('h2'), 4.5, {
    label: `${theme} 帮助面板标题`,
  })
  await expectTextContrastAtLeast(dialog.locator('.shortcuts-platform-note'), 4.5, {
    label: `${theme} 帮助面板平台说明`,
  })
  await expectTextContrastAtLeast(dialog.locator('.shortcuts-group h3').first(), 4.5, {
    label: `${theme} 帮助面板分组标题`,
  })
  await expectTextContrastAtLeast(dialog.locator('tbody th').first(), 4.5, {
    label: `${theme} 帮助面板操作说明`,
  })
  await expectTextContrastAtLeast(dialog.locator('tbody td').first(), 4.5, {
    label: `${theme} 帮助面板按键列`,
  })
  await expectTextContrastAtLeast(dialog.locator('kbd').first(), 4.5, {
    label: `${theme} 帮助面板按键徽标`,
  })
  await expectTextContrastAtLeast(dialog.locator('thead th').first(), 4.5, {
    label: `${theme} 帮助面板表头`,
  })

  const samples = await expectMinVisibleFontSize(
    page,
    '[data-testid="shortcuts-help-dialog"]',
    12,
    `${theme} 帮助面板`,
  )
  expect(samples.length).toBeGreaterThan(30)

  // 表体文字（操作说明与按键列）不小于正文 14px
  const bodyFontSizes = await dialog.evaluate((node) => {
    const pick = (selector: string) =>
      Array.from(node.querySelectorAll(selector)).map((el) =>
        Number.parseFloat(getComputedStyle(el).fontSize),
      )
    return { actions: pick('tbody th'), keys: pick('tbody td') }
  })
  expect(bodyFontSizes.actions).toHaveLength(18)
  expect(bodyFontSizes.keys).toHaveLength(18)
  expect(Math.min(...bodyFontSizes.actions)).toBeGreaterThanOrEqual(14)
  expect(Math.min(...bodyFontSizes.keys)).toBeGreaterThanOrEqual(14)
}

test.describe('快捷键帮助、平台化文案与保存快捷键（issue #157）', () => {
  test('@F9.15 Windows 键位下侧栏显示 Ctrl+K 且界面不出现 ⌘，按 ? 打开快捷键帮助、Esc 关闭并归还焦点', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 1. 侧栏搜索按钮：徽标与悬停提示都是 Ctrl 键位
    const searchButton = page.locator('.sidebar-search-btn')
    await expect(searchButton.locator('kbd')).toHaveText('Ctrl+K')
    await expect(searchButton).not.toContainText('⌘')
    await expect(searchButton).toHaveAttribute('title', '全局命令与元素搜索 (Ctrl+K)')

    // 2. 顶栏各按钮的悬停提示
    await expect(page.getByTestId('command-palette-btn')).toHaveAttribute(
      'title',
      '全局命令面板 (Ctrl+K)',
    )
    await page.getByTestId('canvas-more-btn').click()
    await expect(page.getByTestId('canvas-more-zen-item')).toContainText('Ctrl+Shift+F')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('zoom-in-btn')).toHaveAttribute('title', '放大 (Ctrl+滚轮)')
    await expect(page.getByTestId('zoom-out-btn')).toHaveAttribute('title', '缩小 (Ctrl+滚轮)')
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toHaveAttribute(
      'title',
      '撤销 (Ctrl+Z)',
    )
    await expect(page.getByRole('button', { name: '重做', exact: true })).toHaveAttribute(
      'title',
      '重做 (Ctrl+Shift+Z)',
    )

    // 3. 命令面板里的专注模式条目与顶栏按钮是同一个写法
    await page.keyboard.press('Control+k')
    const palette = page.getByTestId('command-palette')
    await expect(palette).toBeVisible()
    await palette.locator('input').fill('专注')
    await expect(palette.locator('.command-item-shortcut')).toHaveText('Ctrl+Shift+F')
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)

    // 4. 按 ? 打开帮助面板（焦点回到页面主体上，验证关闭后焦点回退到快捷键帮助入口）
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('?')
    const dialog = helpDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('role', 'dialog')
    await expect(dialog).toHaveAttribute('aria-modal', 'true')
    await expect(dialog).toHaveAttribute('data-keyboard-platform', 'windows')
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('键盘快捷键')
    await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['画布', '全局', '对话输入'])

    // 清单内容：与 issue 背景列出的快捷键一一对应（外加本次新增的保存与查看快捷键）
    expect(await groupKeyLabels(page, 'canvas')).toEqual(WINDOWS_KEYS.canvas)
    expect(await groupKeyLabels(page, 'global')).toEqual(WINDOWS_KEYS.global)
    expect(await groupKeyLabels(page, 'agent')).toEqual(WINDOWS_KEYS.agent)
    // 每条操作说明都对应至少一个按键徽标
    expect(await groupActions(page, 'canvas')).toHaveLength(10)
    expect(await groupActions(page, 'global')).toHaveLength(6)
    expect(await groupActions(page, 'agent')).toHaveLength(2)
    expect(await dialog.locator('tbody tr')).toHaveCount(18)

    // 整个页面（含悬停提示）不出现 macOS 键位符号
    const visibleCopy = await page.evaluate(() => {
      const parts = [document.body.textContent ?? '']
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('[title]'))) {
        parts.push(el.getAttribute('title') ?? '')
      }
      return parts.join('\n')
    })
    expect(visibleCopy).not.toMatch(/[⌘⇧⌥⌃]/)

    // 浅色主题下的可读性：对比度与字号
    await expectHelpPanelReadable(page, '浅色')

    // 5. Tab 只在面板内移动；关闭按钮与搜索框都可顺序聚焦，继续 Tab / Shift+Tab 焦点也不离开面板
    await page.keyboard.press('Tab')
    await expect.poll(() => focusedTestId(page)).toBe('shortcuts-help-close')
    for (const [index, key] of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab'].entries()) {
      await page.keyboard.press(key)
      await expect
        .poll(() => focusedTestId(page), `按 ${key} 后焦点仍在面板内`)
        .toBe(index % 2 === 0 ? 'shortcuts-search' : 'shortcuts-help-close')
    }

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => focusedTestId(page)).toBe('shortcuts-help-btn')

    // 关闭后画布快捷键立即恢复：新建一个矩形并删除
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(shapes(page)).toHaveCount(1)
    await page.keyboard.press('Delete')
    await expect(shapes(page)).toHaveCount(0)

    // 6. 深色主题下同样可读
    await openThemePicker(page)
    await page
      .getByTestId('theme-picker-popover')
      .getByRole('radio', { name: '深', exact: true })
      .click()
    await page.keyboard.press('Escape')
    await expect(page.locator('.app-shell')).toHaveAttribute('data-theme', 'dark')
    await helpButton(page).click()
    await expect(dialog).toBeVisible()
    await expectHelpPanelReadable(page, '深色')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('@F9.15 按 Ctrl+S 不弹出浏览器保存对话框：出现「已自动保存」提示且页面未导航', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await installSaveKeyProbe(page)

    const urlBefore = page.url()
    let mainFrameNavigations = 0
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) mainFrameNavigations += 1
    })

    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('workbench-toast')).toContainText('已自动保存')

    // 对照：同样带修饰键、应用没有处理的 Ctrl+G 不会被阻止，说明探针读到的 false / true 是真实结果
    await page.keyboard.press('Control+g')
    await expect
      .poll(() => readSaveKeyProbe(page))
      .toEqual([
        { key: 's', defaultPrevented: true },
        { key: 'g', defaultPrevented: false },
      ])

    // 页面未导航：地址不变、主框架没有发生导航、工作台仍在
    expect(page.url()).toBe(urlBefore)
    expect(mainFrameNavigations).toBe(0)
    await expect(page.locator('.canvas-stage')).toBeVisible()

    // 再按一次提示仍在（不是只在第一次生效）
    await page.keyboard.press('Control+s')
    await expect(page.getByTestId('workbench-toast')).toContainText('已自动保存')
    expect(await readSaveKeyProbe(page)).toHaveLength(3)

    // 焦点在输入框内时同样被拦截，且不会把字母输进输入框
    const input = page.locator('textarea[data-agent-input]')
    await input.click()
    await page.keyboard.press('Control+s')
    await expect(input).toHaveValue('')
    await expect(page.getByTestId('workbench-toast')).toContainText('已自动保存')
  })

  test('@F9.15 帮助面板打开期间画布快捷键作用不到背后的画布，命令面板「查看快捷键」同样能打开面板', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    for (const testId of ['toolbar-create-rectangle', 'toolbar-create-star']) {
      await page.getByTestId(testId).dblclick()
    }
    await shapes(page).first().click()
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()

    // 经顶栏「?」按钮打开：焦点落在面板内
    await helpButton(page).click()
    await expect(helpDialog(page)).toBeVisible()
    expect(
      await page.evaluate(
        () =>
          document
            .querySelector('[data-testid="shortcuts-help-dialog"]')
            ?.contains(document.activeElement) ?? false,
      ),
    ).toBe(true)

    const before = await readShortcutState(page)
    expect(before.highlightedIds).toHaveLength(1)
    const shapeBoxBefore = await shapes(page).first().boundingBox()

    // 面板打开期间依次按画布与全局快捷键（Space 完整按下并抬起）
    for (const key of [
      'Delete',
      'ArrowDown',
      'Shift+ArrowDown',
      'v',
      'h',
      'Control+a',
      'Control+k',
      'Space',
    ]) {
      await page.keyboard.press(key)
    }

    // 落盘文档、画布元素、选中态、创作工具与命令面板全部不变，面板保持打开
    expect(await readShortcutState(page)).toEqual(before)
    const shapeBoxAfter = await shapes(page).first().boundingBox()
    expect(shapeBoxAfter).toEqual(shapeBoxBefore)
    await expect(helpDialog(page)).toBeVisible()

    // 面板打开期间背后的界面点不到：顶栏「?」按钮中心点的命中落在面板遮罩上
    const helpBox = (await helpButton(page).boundingBox())!
    expect(
      await page.evaluate(
        ([x, y]) => {
          const hit = document.elementFromPoint(x, y)
          return hit?.closest('.shortcuts-backdrop, .shortcuts-dialog') !== null
        },
        [helpBox.x + helpBox.width / 2, helpBox.y + helpBox.height / 2],
      ),
    ).toBe(true)

    // 点击面板的关闭按钮：焦点回到顶栏「?」按钮，快捷键随即恢复
    await page.getByTestId('shortcuts-help-close').click()
    await expect(helpDialog(page)).toHaveCount(0)
    await expect.poll(() => focusedTestId(page)).toBe('shortcuts-help-btn')
    await page.keyboard.press('Delete')
    await expect(shapes(page)).toHaveCount(1)
    await expect(page.getByTestId('selection-toolbar')).toHaveCount(0)

    // 命令面板「查看快捷键」：命令面板关闭，帮助面板打开
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('快捷键')
    await expect(palette.locator('.command-item')).toHaveCount(1)
    await expect(palette.locator('.command-item-shortcut')).toHaveText('?')
    await palette.locator('.command-item').click()
    await expect(palette).toHaveCount(0)
    await expect(helpDialog(page)).toBeVisible()
    // 关闭后焦点回到顶栏「?」按钮（命令面板输入框已随面板卸载）
    await page.keyboard.press('Escape')
    await expect(helpDialog(page)).toHaveCount(0)
    await expect.poll(() => focusedTestId(page)).toBe('shortcuts-help-btn')

    // 焦点在输入框内时按 ? 属于正常打字，不打开面板
    const input = page.locator('textarea[data-agent-input]')
    await input.click()
    await page.keyboard.type('??')
    await expect(input).toHaveValue('??')
    await expect(helpDialog(page)).toHaveCount(0)
  })

  test('@F9.15 首次进入工作台出现一次指向帮助入口的提示，关闭后刷新不再出现', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    const hint = page.getByTestId('shortcuts-hint-toast')
    await expect(hint).toBeVisible()
    await expect(hint).toContainText('查看全部快捷键')
    await expect(hint).toContainText('?')
    await expect(page.getByTestId('shortcuts-hint-open')).toHaveText('查看快捷键')
    await expect(page.getByTestId('shortcuts-hint-close')).toHaveAttribute(
      'aria-label',
      '关闭快捷键提示',
    )
    expect(await page.evaluate((key) => window.localStorage.getItem(key), HINT_SEEN_KEY)).toBeNull()

    // 提示不压住顶栏、左上角视口缩放条与左侧工具岛，且位于画布舞台内
    const [hintBox, topbarBox, viewportBarBox, toolbarBox, stageBox] = await Promise.all([
      hint.boundingBox(),
      page.locator('header.topbar').boundingBox(),
      page.locator('.zoom-pill.viewport-bar').boundingBox(),
      page.locator('.floating-toolbar').boundingBox(),
      page.locator('.canvas-stage').boundingBox(),
    ])
    expect(hintBox).not.toBeNull()
    expect(viewportBarBox).not.toBeNull()
    expect(overlaps(hintBox!, topbarBox!)).toBe(false)
    expect(overlaps(hintBox!, viewportBarBox!)).toBe(false)
    expect(overlaps(hintBox!, toolbarBox!)).toBe(false)
    expect(hintBox!.x).toBeGreaterThanOrEqual(stageBox!.x)
    expect(hintBox!.y).toBeGreaterThanOrEqual(stageBox!.y)
    expect(hintBox!.x + hintBox!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width)
    expect(hintBox!.y + hintBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height)

    // 提示的文字区域不拦截鼠标，只有两个按钮接收点击
    const pointerEvents = await hint.evaluate((node) => {
      const resolve = (target: Element) => getComputedStyle(target).pointerEvents
      return {
        container: resolve(node),
        text: resolve(node.querySelector('span')!),
        open: resolve(node.querySelector('[data-testid="shortcuts-hint-open"]')!),
        close: resolve(node.querySelector('[data-testid="shortcuts-hint-close"]')!),
      }
    })
    expect(pointerEvents).toEqual({ container: 'none', text: 'none', open: 'auto', close: 'auto' })
    await expectTextContrastAtLeast(hint.locator('span'), 4.5, { label: '首次提示文字' })
    await expectMinVisibleFontSize(page, '[data-testid="shortcuts-hint-toast"]', 12, '首次提示')

    // 提示里的「查看快捷键」直接打开帮助面板，提示随之收起并记为已看过
    await page.getByTestId('shortcuts-hint-open').click()
    await expect(helpDialog(page)).toBeVisible()
    await expect(hint).toHaveCount(0)
    expect(await page.evaluate((key) => window.localStorage.getItem(key), HINT_SEEN_KEY)).toBe(
      'true',
    )
    await page.keyboard.press('Escape')
    await expect(helpDialog(page)).toHaveCount(0)

    // 刷新后再次进入工作台：不再出现
    await openBlankCanvasWorkspace(page)
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.getByTestId('shortcuts-hint-toast')).toHaveCount(0)
  })

  test('@F9.15 首次提示点关闭后记入本地偏好，同一会话内与刷新后都不再出现', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    const hint = page.getByTestId('shortcuts-hint-toast')
    await expect(hint).toBeVisible()

    await page.getByTestId('shortcuts-hint-close').click()
    await expect(hint).toHaveCount(0)
    expect(await page.evaluate((key) => window.localStorage.getItem(key), HINT_SEEN_KEY)).toBe(
      'true',
    )

    // 同一会话内切到对话视图再回到画布视图，提示不会重新出现
    // #155 之后左侧「AI 助手」不再切换到全屏对话页，全屏对话页从「更多画布操作」菜单进入
    await page.getByTestId('canvas-more-btn').click()
    await page.getByRole('menuitem', { name: /^AI 助手/ }).click()
    await expect(page.locator('.canvas-stage')).toHaveCount(0)
    await page.getByTestId('feed-back-to-canvas').click()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(hint).toHaveCount(0)

    await page.reload()
    await openBlankCanvasWorkspace(page)
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(page.getByTestId('shortcuts-hint-toast')).toHaveCount(0)
  })

  test('@F9.15 平台信号为 macOS 时界面显示 ⌘ / ⇧ 键位，Cmd+S 同样被拦截', async ({ page }) => {
    // 在页面脚本执行前把平台信号改写为 macOS（Chromium 的 userAgentData 与 navigator.platform）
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
    expect(
      await page.evaluate(() => [
        navigator.platform,
        (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform,
      ]),
    ).toEqual(['MacIntel', 'macOS'])

    const searchButton = page.locator('.sidebar-search-btn')
    await expect(searchButton.locator('kbd')).toHaveText('⌘K')
    await expect(searchButton).toHaveAttribute('title', '全局命令与元素搜索 (⌘K)')
    await expect(page.getByTestId('command-palette-btn')).toHaveAttribute(
      'title',
      '全局命令面板 (⌘K)',
    )
    await page.getByTestId('canvas-more-btn').click()
    await expect(page.getByTestId('canvas-more-zen-item')).toContainText('⇧⌘F')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toHaveAttribute(
      'title',
      '撤销 (⌘Z)',
    )
    await expect(page.getByRole('button', { name: '重做', exact: true })).toHaveAttribute(
      'title',
      '重做 (⇧⌘Z)',
    )

    await page.keyboard.press('Control+k')
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('专注')
    await expect(palette.locator('.command-item-shortcut')).toHaveText('⇧⌘F')
    await page.keyboard.press('Escape')
    await expect(palette).toHaveCount(0)

    await page.keyboard.press('?')
    const dialog = helpDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('data-keyboard-platform', 'mac')
    expect(await groupKeyLabels(page, 'global')).toEqual(MAC_KEYS.global)
    expect((await dialog.textContent()) ?? '').not.toContain('Ctrl')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // macOS 的保存快捷键是 Cmd+S：同样不弹出浏览器对话框并提示已自动保存
    await installSaveKeyProbe(page)
    await page.keyboard.press('Meta+s')
    await expect(page.getByTestId('workbench-toast')).toContainText('已自动保存')
    await expect.poll(() => readSaveKeyProbe(page)).toEqual([{ key: 's', defaultPrevented: true }])
  })
})
