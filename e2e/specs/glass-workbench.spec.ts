import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

for (const colorScheme of ['light', 'dark'] as const) {
  test(`@F4.9 ${colorScheme} 窄屏玻璃输入与工具岛互不遮挡，绘图后恢复画纸`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 660, height: 700 })
    await openBlankCanvasWorkspace(page)
    const launcher = page.getByTestId('command-bar-launcher')
    await expect(launcher.getByRole('heading')).toHaveText('今天想画点什么？')
    const tools = page.getByRole('toolbar', { name: '画布创作工具岛' })
    const bounds = await tools.boundingBox()
    expect(bounds!.x + bounds!.width).toBeLessThan((await launcher.boundingBox())!.x)
    await launcher.getByTestId('model-config-trigger').click()
    await expect(page.getByTestId('model-config-popover')).toBeVisible()
    await page.keyboard.press('Escape')
    const indicator = tools.locator('[data-lens="tool"]')
    await expect(indicator).toBeVisible()
    const before = (await indicator.boundingBox())!.y
    const circle = tools.getByTestId('toolbar-create-circle')
    await circle.click()
    await expect(circle).toHaveAttribute('aria-pressed', 'true')
    await expect(circle.locator('[data-lens="tool"]')).toBeVisible()
    await expect
      .poll(async () => Math.round((await indicator.boundingBox())!.y))
      .toBe(Math.round((await circle.boundingBox())!.y))
    expect((await indicator.boundingBox())!.y).toBeGreaterThan(before)
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect
      .poll(() =>
        page.locator('.canvas-stage').evaluate((el) => getComputedStyle(el, '::before').opacity),
      )
      .toBe('0')
    await expect(page.locator('[data-role="canvas-background"]')).not.toHaveCSS(
      'fill',
      'rgba(0, 0, 0, 0)',
    )
  })
}
test('@F2.11 减少动态效果时工具切换和对话抽屉即时响应', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openBlankCanvasWorkspace(page)
  const toolbar = page.locator('.floating-toolbar')
  await expect(toolbar.locator('[data-lens="tool"]')).toHaveCSS('transform', 'none')
  await page.getByTestId('toggle-right-workbench-btn').click()
  const drawer = page.getByTestId('right-workbench')
  await expect(drawer).toHaveCSS('animation-name', 'none')
  await expect(drawer.locator('.right-workbench-inner')).toHaveCSS('animation-name', 'none')
  await drawer.getByTestId('right-tab-inspector').click()
  await expect(drawer.getByTestId('right-tab-inspector')).toHaveAttribute('aria-selected', 'true')
  await drawer.getByTestId('right-tab-agent').click()
  await drawer.getByTestId('drawer-close-btn').click()
  await expect(page.getByTestId('command-bar-launcher')).toBeVisible()
})

test('@F2.11 手机宽度下对话输入与底部展开按钮不重叠', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('toggle-right-workbench-btn').click()
  const pill = page.getByTestId('command-bar-expand-pill')
  const composer = page.locator('.agent-sidebar-panel .agent-composer')
  await expect(composer).toBeVisible()
  await expect
    .poll(async () => {
      const box = await composer.boundingBox()
      return box!.y + box!.height <= (await pill.boundingBox())!.y
    })
    .toBe(true)
  await pill.click()
  await expect(page.getByTestId('right-workbench')).toHaveCount(0)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`@F2.11 ${colorScheme} 导航、设置和全屏对话共用玻璃外壳`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await openBlankCanvasWorkspace(page)
    const sidebar = page.locator('.sidebar')
    const create = sidebar.locator('.new-canvas-btn')
    const upload = sidebar.getByTestId('sidebar-import-canvas-btn')
    await expect(sidebar).toHaveCSS('transition-duration', '0s')
    expect((await create.boundingBox())!.y).toEqual((await upload.boundingBox())!.y)
    await sidebar.getByRole('button', { name: '收起侧栏' }).click()
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true')
    await sidebar.getByRole('button', { name: '展开侧栏' }).click()
    const settings = sidebar.getByRole('button', { name: '设置' })
    await settings.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.settings-modal')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(settings).toBeFocused()
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('open-feed-view-menu-item').click()
    const welcome = page.getByTestId('feed-agent-empty')
    await expect(welcome).toBeVisible()
    await expect(welcome.getByRole('button')).toHaveCount(3)
    await page.getByTestId('feed-back-to-canvas').click()
    await page.setViewportSize({ width: 660, height: 844 })
    await expect(create).toBeVisible()
    expect((await create.boundingBox())!.x).toEqual((await upload.boundingBox())!.x)
  })
}

test('@F2.11 导航与画布上下对齐，圆角只裁画纸底纹，工具选中时图标保持静止', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openBlankCanvasWorkspace(page)
  const sidebar = page.locator('.sidebar')
  const workspace = page.getByTestId('workbench-shell')
  const stage = page.locator('.canvas-stage')
  const aligned = async () => {
    const nav = (await sidebar.boundingBox())!
    const shell = (await workspace.boundingBox())!
    expect(shell.y).toBe(nav.y)
    expect(shell.height).toBe(nav.height)
    expect(shell.x - nav.x - nav.width).toBe(nav.y)
    expect(page.viewportSize()!.width - shell.x - shell.width).toBe(nav.y)
    await expect(stage).toHaveCSS(
      'border-bottom-left-radius',
      await sidebar.evaluate((el) => getComputedStyle(el).borderRadius),
    )
    expect(
      await stage.evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius)),
    ).toBeGreaterThan(0)
  }
  await aligned()
  const circle = page.getByTestId('toolbar-create-circle')
  await circle.click()
  await expect(circle.locator('svg')).toHaveCSS('animation-name', 'none')
  const frame = page.locator('.canvas-frame')
  await expect(frame).toHaveCSS('overflow', 'visible')
  await expect(frame.locator('[data-component="canvas-view"] > svg')).toHaveCSS(
    'overflow',
    'visible',
  )
  await expect(frame.locator('[data-role="canvas-background"]')).toHaveCSS('clip-path', /round/)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(circle.locator('svg')).toHaveCSS('animation-name', 'none')
  await sidebar.getByRole('button', { name: '收起侧栏' }).click()
  await aligned()
  await page.setViewportSize({ width: 660, height: 700 })
  await aligned()
})

test('@F2.11 玻璃组件在导航和输入区生效，竖向工具栏支持方向键和键盘选中', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  const toolbar = page.getByRole('toolbar', { name: '画布创作工具岛' })
  for (const root of ['.sidebar', '.command-bar-form', '.floating-toolbar', '.viewport-bar']) {
    const glass = page.locator(root + ' > .glass-layer')
    await expect(glass).toHaveAttribute('aria-hidden', 'true')
    await expect(glass).toHaveCSS('pointer-events', 'none')
    await expect(glass.locator('.lg__specular')).toHaveCount(1)
  }
  await toolbar.getByRole('button', { name: '选择模式', exact: true }).focus()
  await page.keyboard.press('ArrowDown')
  const hand = toolbar.getByRole('button', { name: '平移模式', exact: true })
  await expect(hand).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(hand).toHaveAttribute('aria-pressed', 'true')
  await expect(hand.locator('[data-lens="tool"]')).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`@F2.11 ${colorScheme} 玻璃操作和工具图标悬停、按下时尺寸与位置保持稳定`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' })
    await openBlankCanvasWorkspace(page)
    await page.evaluate(() => document.fonts.ready)
    const nav = ['.new-canvas-btn', '.sidebar-import-btn', '.sidebar-settings-btn']
    for (const selector of [...nav, '.command-bar-launcher-pill', '.ftool-btn', '.viewport-btn']) {
      const button = page.locator(selector).first()
      await expect(button).toBeVisible()
      if (nav.includes(selector) || selector === '.command-bar-launcher-pill') {
        await expect(button).toHaveCSS('backdrop-filter', /url\(/)
        await expect(button.locator('.lg__specular')).toBeVisible()
      }
      const measure = () =>
        button.evaluate(async (el) => {
          await Promise.all(
            el
              .getAnimations({ subtree: true })
              .filter((a) => a.effect?.getComputedTiming().iterations === 1)
              .map((a) => a.finished.catch(() => {})),
          )
          return [el, ...el.querySelectorAll('svg:not(.lg__defs)')].map((node) => {
            const { x, y, width, height } = node.getBoundingClientRect()
            return { x, y, width, height, rotate: getComputedStyle(node).rotate }
          })
        })
      const initial = await measure()
      await button.hover()
      expect(await measure()).toEqual(initial)
      await page.mouse.down()
      expect(await measure()).toEqual(initial)
      await page.mouse.move(1, 1)
      await page.mouse.up()
    }
    await page.setViewportSize({ width: 660, height: 700 })
    for (const selector of nav) {
      await expect(page.locator(selector + ' svg:not(.lg__defs)')).toBeVisible()
    }
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`@F2.11 ${colorScheme} 玻璃按钮无染色，选中层仅用中性明暗，减少透明度时恢复实底`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme })
    await openBlankCanvasWorkspace(page)
    const clear = 'rgba(0, 0, 0, 0)'
    const buttons = page.locator('.sidebar [data-tone],.command-bar-launcher-pill')
    await expect(buttons).toHaveCount(6)
    for (const button of await buttons.all()) {
      await expect(button).toHaveClass(/lg--clear/)
      await expect(button).toHaveCSS('background-color', clear)
      await expect(button).toHaveCSS('background-image', 'none')
      await expect(button.locator('.lg__tint')).toHaveCSS('background-color', clear)
    }
    const send = page.locator('.command-bar-shell .send-btn')
    await expect(send).toHaveCSS('background-color', clear)
    await expect(send).toHaveCSS('background-image', 'none')
    for (const selector of ['[data-lens="tool"]', '.viewport-btn.active']) {
      const lens = page.locator(selector)
      await expect(lens).toHaveCSS('background-image', 'none')
      await expect(lens).toHaveCSS('background-color', /^rgba\((\d+), \1, \1, 0\.\d+\)$/)
    }
    const create = page.locator('.new-canvas-btn')
    await page.keyboard.press('Tab')
    await create.focus()
    await expect(create).toHaveCSS('outline-style', 'solid')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-transparency', value: 'reduce' },
        { name: 'prefers-color-scheme', value: colorScheme },
      ],
    })
    await expect(create.locator('.lg__tint')).toHaveCSS('background-color', /^rgb\(/)
    await expect(create.locator('.lg__specular')).toBeHidden()
  })
}
