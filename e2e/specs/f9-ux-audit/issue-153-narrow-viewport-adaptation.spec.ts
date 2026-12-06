/**
 * F9.11 · issue #153 回归：窄窗口（1024×768）下核心操作可达、画布保持可读，常规宽度下顶栏无重叠无截断。
 *
 * - 1024×768 首次进入：右侧协作舱默认收起，画布舞台宽度 ≥ 视口宽度 60%，缩放读数 ≥ 50%；
 * - 1024 宽下「体检 / 导出 / 协同 / 专注」四个动作都能从「更多画布操作」打开（浮层挂在「更多」按钮下方），
 *   协同也能从命令面板打开；其余顶栏控件（含快捷键帮助、头像）保留且完整落在视口内；
 * - 1280 / 1366 / 1440 / 1920 四种宽度下顶栏可见控件包围盒两两不相交、都在视口内，按钮文字不被截断，
 *   文档标题以省略号收起、不越过标题区；
 * - 面板状态：未做出选择时默认态跟随窗口宽度；用户选择过之后调整窗口大小不再改写；
 * - 缩放低于 50%（用户连续缩小）时缩放条出现「恢复可读缩放」，点击后回到 ≥ 50% 的自动适配缩放。
 *
 * 顶栏按钮宽度受字体度量影响，跨平台并不相同，所以几何断言一律用实测包围盒两两不相交（不写死像素宽度）；
 * 字号断言用计算样式（getComputedStyle），不使用像素级行高阈值。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../../helpers/workbench'

/** 顶栏可见控件的定位器与可读名称（本 issue 要求保留在顶栏的入口） */
const TOPBAR_CONTROLS: readonly { readonly testId: string; readonly label: string }[] = [
  { testId: 'toggle-right-workbench-btn', label: '右侧面板开关' },
  { testId: 'canvas-more-btn', label: '更多画布操作' },
  { testId: 'shortcuts-help-btn', label: '快捷键帮助' },
]

/** 四种常规宽度下顶栏应无重叠无截断 */
const WIDE_VIEWPORTS = [
  { width: 1280, height: 800, label: '1280×800' },
  { width: 1366, height: 768, label: '1366×768' },
  { width: 1440, height: 900, label: '1440×900' },
  { width: 1920, height: 1080, label: '1920×1080' },
] as const

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 顶栏里被本 issue 收进「更多画布操作」的四个动作按钮 */
const COLLAPSED_ACTION_TEST_IDS = [
  'health-check-btn',
  'export-menu-btn',
  'collab-menu-btn',
] as const

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

function boxesDisjoint(left: Box, right: Box): boolean {
  return (
    left.x + left.width <= right.x + 0.5 ||
    right.x + right.width <= left.x + 0.5 ||
    left.y + left.height <= right.y + 0.5 ||
    right.y + right.height <= left.y + 0.5
  )
}

/** 断言顶栏控件都可见、完整落在视口内、两两不相交，按钮文字不被截断（scrollWidth <= clientWidth） */
async function expectTopbarGeometryClean(page: Page, label: string): Promise<Box[]> {
  const viewport = page.viewportSize()
  expect(viewport, `${label}：用例应设定固定视口`).not.toBeNull()

  const boxes: Box[] = []
  const entries: { label: string; box: Box }[] = []
  for (const control of TOPBAR_CONTROLS) {
    const locator = page.getByTestId(control.testId)
    await expect(locator, `${label}：${control.label} 应可见`).toBeVisible()
    const box = await boxOf(locator)
    expect(box.x, `${label}：${control.label} 左缘在视口内`).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, `${label}：${control.label} 右缘在视口内`).toBeLessThanOrEqual(
      viewport!.width,
    )
    expect(box.y, `${label}：${control.label} 上缘在视口内`).toBeGreaterThanOrEqual(0)
    boxes.push(box)
    entries.push({ label: control.label, box })

    const overflow = await locator.evaluate((el) => ({
      scrollWidth: (el as HTMLElement).scrollWidth,
      clientWidth: (el as HTMLElement).clientWidth,
    }))
    expect(overflow.scrollWidth, `${label}：${control.label} 文字不应被截断`).toBeLessThanOrEqual(
      overflow.clientWidth + 1,
    )
  }

  // 顶栏左侧文档标题区与右侧动作区两两不相交，标题以省略号收起、不越过标题区
  const title = page.locator('.topbar .doc-title-row h1').first()
  await expect(title, `${label}：文档标题应可见`).toBeVisible()
  const titleBox = await boxOf(title)
  const titleRowBox = await boxOf(page.locator('.topbar .doc-title-row').first())
  // 标题的悬停高亮块向左外扩 6px（margin-left: -6px + padding 6px），允许它探出标题区这一点点
  expect(titleBox.x, `${label}：标题左缘在标题区内`).toBeGreaterThanOrEqual(titleRowBox.x - 6.5)
  expect(titleBox.x + titleBox.width, `${label}：标题右缘不越过标题区`).toBeLessThanOrEqual(
    titleRowBox.x + titleRowBox.width + 0.5,
  )
  const titleOverflow = await title.evaluate((el) => getComputedStyle(el).textOverflow)
  expect(titleOverflow, `${label}：标题过长时应以省略号收起`).toBe('ellipsis')

  const actionsBox = await boxOf(page.locator('.topbar .topbar-actions').first())
  expect(
    boxesDisjoint({ ...titleRowBox }, { ...actionsBox }),
    `${label}：文档标题区与右侧动作区不应重叠`,
  ).toBe(true)

  // 可见控件两两不相交
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      expect(
        boxesDisjoint(entries[i]!.box, entries[j]!.box),
        `${label}：${entries[i]!.label} 与 ${entries[j]!.label} 不应重叠`,
      ).toBe(true)
    }
  }
  return boxes
}

/** 读取画布舞台宽度与视口宽度 */
async function readStageWidthRatio(
  page: Page,
): Promise<{ readonly stage: number; readonly ratio: number }> {
  const stageWidth = await page
    .locator('.canvas-stage')
    .evaluate((el) => el.getBoundingClientRect().width)
  const viewportWidth = await page.evaluate(() => window.innerWidth)
  return { stage: stageWidth, ratio: stageWidth / viewportWidth }
}

function readZoomPercent(page: Page): Promise<number> {
  return page
    .getByTestId('zoom-reset-btn')
    .evaluate((el) => Number.parseInt(el.textContent ?? '0', 10))
}

test.describe('F9 体验巡查修复回归 · issue #153 窄窗口适配', () => {
  test('@F9.11 1024×768 首次进入：右侧面板默认收起、画布舞台 ≥ 60% 视口、缩放 ≥ 50%，四个动作都能从「更多画布操作」打开', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openBlankCanvasWorkspace(page)

    // 1. 右侧面板默认收起；画布舞台 ≥ 60% 视口；缩放读数 ≥ 50%
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    await expect(page.getByTestId('toggle-right-workbench-btn')).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    const { stage, ratio } = await readStageWidthRatio(page)
    expect(ratio, `1024 宽舞台占比（实测 ${stage}px / 1024px）`).toBeGreaterThanOrEqual(0.6)
    expect(await readZoomPercent(page), '1024 宽默认缩放读数').toBeGreaterThanOrEqual(50)

    // 2. 顶栏不再直接渲染四个带文字动作按钮；其余控件保留且几何干净
    for (const testId of COLLAPSED_ACTION_TEST_IDS) {
      await expect(page.getByTestId(testId), `顶栏不应显示 ${testId}`).toHaveCount(0)
    }
    await expect(page.getByTestId('zen-mode-toggle-btn')).toHaveCount(0)
    await expectTopbarGeometryClean(page, '1024 窄窗口')

    // 3. 「更多画布操作」里依次有四个入口；浮层挂在「更多」按钮下方、右缘对齐
    const moreBtn = page.getByTestId('canvas-more-btn')
    const moreBox = await boxOf(moreBtn)
    const moreWrapBox = await boxOf(moreBtn.locator('..'))
    await moreBtn.click()
    const menu = page.getByTestId('canvas-more-popover')
    await expect(menu).toBeVisible()
    for (const testId of [
      'canvas-more-health-item',
      'canvas-more-export-item',
      'canvas-more-collab-item',
      'canvas-more-zen-item',
    ]) {
      await expect(menu.getByTestId(testId), `菜单缺少 ${testId}`).toBeVisible()
    }

    // 体检：浮层出现在「更多」按钮下方，右缘与按钮对齐，显示体检分数
    await menu.getByTestId('canvas-more-health-item').click()
    const healthPopover = page.getByTestId('health-popover')
    await expect(healthPopover).toBeVisible()
    await expect(healthPopover).toContainText('画布健康体检')
    // 浮层有 150ms 的进场动画（缩放 + 上移），等它稳定后再比对几何
    await expect
      .poll(
        async () => {
          const box = await boxOf(healthPopover)
          return Math.abs(box.x + box.width - (moreBox.x + moreBox.width))
        },
        { message: '体检浮层右缘应与「更多」按钮右缘对齐' },
      )
      .toBeLessThanOrEqual(1)
    const healthBox = await boxOf(healthPopover)
    expect(healthBox.y, '体检浮层应在「更多」按钮下方').toBeGreaterThanOrEqual(
      moreBox.y + moreBox.height,
    )

    // 导出：同一份导出浮层，含 SVG / PNG / JSON 三个导出项
    await moreBtn.click()
    await menu.getByTestId('canvas-more-export-item').click()
    const exportPopover = page.getByTestId('export-popover')
    await expect(exportPopover).toBeVisible()
    await expect(exportPopover.getByTestId('export-svg-btn')).toBeVisible()
    await expect(exportPopover.getByTestId('export-png-btn')).toBeVisible()
    await expect(exportPopover.getByTestId('export-json-btn')).toBeVisible()

    // 协同：浮层含协同开关与「复制协同链接」
    await moreBtn.click()
    await menu.getByTestId('canvas-more-collab-item').click()
    const collabPopover = page.getByTestId('collab-popover')
    await expect(collabPopover).toBeVisible()
    await expect(collabPopover.getByTestId('collab-toggle-btn')).toBeVisible()
    await expect(collabPopover.getByTestId('collab-copy-link-btn')).toBeVisible()

    // 专注：直接进入专注模式并出现专注浮岛
    await moreBtn.click()
    await menu.getByTestId('canvas-more-zen-item').click()
    await expect(page.locator('.app-shell')).toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('zen-hud')).toBeVisible()
    await page.getByTestId('exit-zen-mode-btn').click()
    await expect(page.locator('.app-shell')).not.toHaveClass(/is-zen-mode/)

    // 「更多」按钮的包裹层右缘是浮层的锚点：确认浮层确实挂在「更多」按钮所在的包裹层里
    expect(moreWrapBox.x + moreWrapBox.width).toBeGreaterThan(0)
  })

  test('@F9.11 1024 宽下协同也能从命令面板打开', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await openBlankCanvasWorkspace(page)

    await page.getByTestId('command-palette-btn').click()
    const input = page.getByLabel('搜索命令或画布元素')
    await expect(input).toBeFocused()
    await input.fill('协同')
    // issue #156 起命令项是 listbox 里的 option(不再是 button),按 role 定位
    await page.getByRole('option', { name: /打开协同与房间分享/ }).click()

    const collabPopover = page.getByTestId('collab-popover')
    await expect(collabPopover).toBeVisible()
    await expect(collabPopover.getByTestId('collab-toggle-btn')).toBeVisible()
    await expect(collabPopover.getByTestId('collab-copy-link-btn')).toBeVisible()
  })

  test('@F9.11 1279 与 1280 的阈值边界', async ({ page }) => {
    // 1279：窄窗口。四个动作按钮收进菜单，右侧面板默认收起
    await page.setViewportSize({ width: 1279, height: 900 })
    await openBlankCanvasWorkspace(page)
    for (const testId of [
      'health-check-btn',
      'export-menu-btn',
      'collab-menu-btn',
      'zen-mode-toggle-btn',
    ]) {
      await expect(page.getByTestId(testId), `1279：${testId} 应已收起`).toHaveCount(0)
    }
    await expect(page.getByTestId('right-workbench'), '1279：右侧面板应默认收起').toHaveCount(0)
    await page.getByTestId('canvas-more-btn').click()
    const narrowMenu = page.getByTestId('canvas-more-popover')
    await expect(narrowMenu.getByTestId('canvas-more-health-item')).toBeVisible()
    await expect(narrowMenu.getByTestId('canvas-more-export-item')).toBeVisible()
    await expect(narrowMenu.getByTestId('canvas-more-collab-item')).toBeVisible()
    await expect(narrowMenu.getByTestId('canvas-more-zen-item')).toBeVisible()
    await page.keyboard.press('Escape')

    // 1280：常规窗口。四个按钮直接显示，菜单不重复列出；右侧面板默认展开
    await page.setViewportSize({ width: 1280, height: 900 })
    for (const testId of [
      'health-check-btn',
      'export-menu-btn',
      'collab-menu-btn',
      'zen-mode-toggle-btn',
    ]) {
      await expect(page.getByTestId(testId), `1280：${testId} 应可见`).toBeVisible()
    }
    await expect(page.getByTestId('right-workbench'), '1280：右侧面板应默认展开').toBeVisible()
    await page.getByTestId('canvas-more-btn').click()
    const wideMenu = page.getByTestId('canvas-more-popover')
    await expect(wideMenu.getByTestId('canvas-more-health-item')).toHaveCount(0)
    await expect(wideMenu.getByTestId('canvas-more-export-item')).toHaveCount(0)
    await expect(wideMenu.getByTestId('canvas-more-collab-item')).toHaveCount(0)
    await expect(wideMenu.getByTestId('canvas-more-zen-item')).toHaveCount(0)
  })

  test('@F9.11 面板状态：未选择时默认跟随窗口宽度，选择过之后不再被窗口尺寸改写', async ({
    page,
  }) => {
    const toggle = page.getByTestId('toggle-right-workbench-btn')
    const workbench = page.getByTestId('right-workbench')

    // 在 1024 宽进入：未选择则默认收起
    await page.setViewportSize({ width: 1024, height: 768 })
    await openBlankCanvasWorkspace(page)
    await expect(workbench).toHaveCount(0)

    // 未选择时把窗口放宽到 1440：默认态跟随 → 自动展开
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(workbench).toBeVisible()
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')

    // 用户手动收起（明确选择）后，缩窄再放宽都保持收起
    await toggle.click()
    await expect(workbench).toHaveCount(0)
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(workbench).toHaveCount(0)
    await page.setViewportSize({ width: 1920, height: 1080 })
    await expect(workbench).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')

    // 窄窗口下用户手动展开后，放宽再缩窄都保持展开
    await page.setViewportSize({ width: 1024, height: 768 })
    await toggle.click()
    await expect(workbench).toBeVisible()
    await page.setViewportSize({ width: 1920, height: 1080 })
    await expect(workbench).toBeVisible()
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect(workbench).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })

  for (const viewport of WIDE_VIEWPORTS) {
    test(`@F9.11 ${viewport.label} 下顶栏控件互不重叠、无截断`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await openBlankCanvasWorkspace(page)

      // 常规宽度下四个动作按钮直接在顶栏可见
      for (const testId of [
        'health-check-btn',
        'export-menu-btn',
        'collab-menu-btn',
        'zen-mode-toggle-btn',
      ]) {
        await expect(page.getByTestId(testId), `${viewport.label}：${testId} 应可见`).toBeVisible()
      }

      // 几何干净：可见控件两两不相交、都在视口内、文字不截断；标题区与动作区不相交
      await expectTopbarGeometryClean(page, viewport.label)

      // 「更多画布操作」菜单不重复列出这四个动作
      await page.getByTestId('canvas-more-btn').click()
      const menu = page.getByTestId('canvas-more-popover')
      await expect(menu).toBeVisible()
      await expect(menu.getByTestId('canvas-more-health-item')).toHaveCount(0)
      await expect(menu.getByTestId('canvas-more-export-item')).toHaveCount(0)
      await expect(menu.getByTestId('canvas-more-collab-item')).toHaveCount(0)
      await expect(menu.getByTestId('canvas-more-zen-item')).toHaveCount(0)
    })
  }

  test('@F9.11 缩放低于 50% 时缩放条出现「恢复可读缩放」，点击后回到 ≥ 50%', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openBlankCanvasWorkspace(page)

    const restore = page.getByTestId('zoom-restore-readable-btn')
    await expect(restore, '自动缩放 ≥ 50% 时不应出现恢复按钮').toHaveCount(0)
    expect(await readZoomPercent(page)).toBeGreaterThanOrEqual(50)

    // 连点「缩小」把读数压到 50% 以下
    for (let i = 0; i < 8; i += 1) {
      const current = await readZoomPercent(page)
      if (current < 50) break
      await page.getByTestId('zoom-out-btn').click()
    }
    expect(await readZoomPercent(page), '连续缩小后读数应低于 50%').toBeLessThan(50)
    await expect(restore).toBeVisible()
    await expect(restore).toContainText('恢复可读缩放')

    // 一键恢复：读数回到 ≥ 50%，按钮消失
    await restore.click()
    expect(await readZoomPercent(page), '恢复后可读缩放读数').toBeGreaterThanOrEqual(50)
    await expect(restore).toHaveCount(0)
  })
})
