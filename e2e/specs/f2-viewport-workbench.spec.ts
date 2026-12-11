import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { getThemePreset } from '../../src/app/themePresets'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openExportMenu,
  openThemePicker,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('F2 视口控制、工作台交互与多画布会话管理', () => {
  test('@F2.1 @F2.2 @F2.3 视口缩放复位、小地图折叠与右侧三标签检查器双向编辑', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    // 创建一个矩形节点用于检查器双向绑定测试
    await page.getByTestId('toolbar-create-rectangle').click()
    const shape = page.locator('.canvas-frame svg g[data-element-id]').first()
    await shape.click()

    // 1. 展开抽屉：三标签切换与检查器修改文本和预设颜色 (@F2.3)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-audit').click()
    await expect(page.getByTestId('audit-timeline')).toBeVisible()
    await page.getByTestId('right-tab-inspector').click()
    await expect(page.getByTestId('inspector-editor')).toBeVisible()

    const textInput = page.getByTestId('inspector-text-input')
    await textInput.fill('检查器双向改名')
    await textInput.blur()
    await expect(shape).toContainText('检查器双向改名')

    const firstColorPreset = page.locator('[data-testid^="inspector-color-"]').first()
    if (await firstColorPreset.isVisible()) {
      await firstColorPreset.click()
    }

    // 2. 视口放大、缩小、自适应与重置 (@F2.1)
    const resetBtn = page.getByTestId('zoom-reset-btn')
    const initialZoomText = await resetBtn.textContent()
    await page.getByTestId('zoom-in-btn').click()
    await expect(resetBtn).not.toHaveText(initialZoomText ?? '')
    await page.getByTestId('zoom-out-btn').click()
    await page.getByTestId('zoom-fit-btn').click()
    await resetBtn.click()
    await expect(resetBtn).toContainText('100%')

    // 3. 小地图展开与收起 (@F2.2)
    await expect(page.getByTestId('canvas-minimap')).toBeVisible()
    await page.getByTestId('minimap-toggle-btn').click()
    await expect(page.getByTestId('canvas-minimap')).toHaveCount(0)
    await page.getByTestId('minimap-toggle-btn').click()
    await expect(page.getByTestId('canvas-minimap')).toBeVisible()
  })

  test('@F2.4 @F2.5 全局命令面板唤醒执行、亮暗主题切换与归因图例按来源聚光过滤', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 先由 AI 创建元素，再手工新增一个元素，构造混合归因画布
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)

    // 1. 亮暗主题切换 (@F2.5)
    const appShell = page.locator('.app-shell')
    const beforeTheme = await appShell.getAttribute('data-theme')
    await openThemePicker(page)
    await page
      .getByTestId('theme-picker-popover')
      .getByRole('radio', { name: beforeTheme === 'dark' ? '浅' : '深', exact: true })
      .click()
    await page.keyboard.press('Escape')
    const afterTheme = await appShell.getAttribute('data-theme')
    expect(afterTheme).not.toBe(beforeTheme)

    // 2. 归因着色开关与按来源过滤 (@F2.5)
    const legend = page.getByTestId('attribution-legend')
    if (!(await legend.isVisible())) {
      await page.getByTestId('attribution-toggle-btn').click()
    }
    await expect(legend).toBeVisible()
    await page.getByTestId('attribution-filter-agent').click()
    await page.getByTestId('attribution-filter-agent').click()

    // 3. 命令面板搜索并执行切换操作日志标签 (@F2.4)
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await expect(palette).toBeVisible()
    await palette.locator('input').fill('人机操作日志')
    await palette.locator('input').press('Enter')
    await expect(page.getByTestId('audit-timeline')).toBeVisible()
  })

  test('@F2.6 开屏模板建图、多画布新建与多会话间无损切换', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    // 在空白画布点击内置模板快速生成画布一内容
    const firstTemplate = page.locator('[data-testid^="template-"]').first()
    await expect(firstTemplate).toBeVisible()
    await firstTemplate.click()
    await expect(page.locator('.canvas-frame svg g[data-type="shape"]').first()).toBeVisible()
    const canvas1Count = await page.locator('.canvas-frame svg g[data-element-id]').count()
    expect(canvas1Count).toBeGreaterThan(1)

    // 通过命令面板触发新建第二张画布（非空画布会弹出新建确认框）
    await page.getByTestId('command-palette-btn').click()
    const palette = page.getByTestId('command-palette')
    await palette.locator('input').fill('新建画布')
    await palette.locator('input').press('Enter')

    const confirmDialogBtn = page.locator('.confirm-dialog .confirm-danger')
    await expect(confirmDialogBtn).toBeVisible()
    await confirmDialogBtn.click()

    // 进入新空白画布并只创建 1 个星形节点（若停在起始页，则经唯一的「从空白画布开始」入口进入）
    const startBlankBtn = page.getByRole('button', { name: '从空白画布开始' })
    if (await startBlankBtn.isVisible()) {
      await startBlankBtn.click()
    }
    await page.getByTestId('toolbar-create-star').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)

    // 切回第一张画布，验证元素数量完好保留（列表按更新时间倒序，当前画布不一定在首位）
    const otherCanvas = page.locator('.recent-item:not(.active)')
    await expect(otherCanvas).toHaveCount(1)
    await otherCanvas.first().click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(canvas1Count)
  })

  test('@F2.7 @F4.6 三态主题一致、统一 + / @ / / 上下文输入、键盘导航、右侧协作舱折叠与 1024px 工具栏防裁切', async ({
    page,
  }) => {
    // 1. 系统深色偏好下，工作台直接保持深色主题，抽屉默认收起且无底部重复输入框 (@F2.7)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    const appShell = page.locator('.app-shell')
    await expect(appShell).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('.canvas-frame svg [data-role="canvas-background"]')).toBeVisible()
    await expect(page.locator('.canvas-agent-composer')).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)

    // 2. 展开抽屉并测试一键折叠与重新展开 (@F2.7)
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    await page.getByTestId('toggle-right-workbench-btn').click()
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toBeVisible()

    // 3. 统一画布指令栏内 + 菜单可选择画布技能 (@F4.6)
    const commandBarLauncher = page.getByTestId('command-bar-launcher')
    await commandBarLauncher.getByTestId('composer-add-context-btn').click()
    const ctxMenu = commandBarLauncher.getByTestId('context-menu')
    await expect(ctxMenu).toBeVisible()
    await ctxMenu.getByTestId('ctx-action-skills').click()
    await commandBarLauncher.getByTestId('skill-option-structured-scene').click()
    await expect(commandBarLauncher.getByTestId('active-skill-chip')).toBeVisible()

    // 4. 创建节点并在统一画布指令栏测试中文紧邻 @ 触发、Escape 关闭与键盘 Enter 选中挂载胶囊 (@F4.6)
    await page.getByTestId('template-flow').click()
    await expect(page.locator('.canvas-frame svg g[data-type="shape"]').first()).toBeVisible()

    const commandBar = page.getByTestId('command-bar-docked')
    const composerInput = commandBar.getByLabel('指令输入')
    await composerInput.fill('请调整@')
    const mentionPicker = commandBar.getByTestId('mention-picker')
    await expect(mentionPicker).toBeVisible()

    // 按 Escape 关闭浮层后不再强行弹回
    await composerInput.press('Escape')
    await expect(mentionPicker).toHaveCount(0)

    // 重新触发后悬停高亮并按 Enter 选中挂载胶囊而不误提交原文
    await composerInput.fill('请优化 @')
    await expect(mentionPicker).toBeVisible()
    const firstOption = mentionPicker.locator('[data-testid^="mention-option-"]').first()
    await firstOption.hover()
    await expect(page.locator('.canvas-frame svg g[data-highlighted="true"]').first()).toBeVisible()
    await composerInput.press('Enter')
    await expect(commandBar.locator('[data-testid^="mention-chip-"]').first()).toBeVisible()
    await expect(composerInput).toHaveValue('请优化')

    // 5. 1024×768 窄视口下底部创作工具栏星形按钮完整可见无裁切 (@F2.7)
    await page.setViewportSize({ width: 1024, height: 768 })
    const starBtn = page.getByTestId('toolbar-create-star')
    await expect(starBtn).toBeVisible()
    const starBox = await starBtn.boundingBox()
    expect(starBox).not.toBeNull()
    expect(starBox!.x).toBeGreaterThanOrEqual(0)
    expect(starBox!.x + starBox!.width).toBeLessThanOrEqual(1024)
  })

  test('@F2.8 8 套声明式主题预设切换、极性记忆、画布底色与 SVG 导出联动及刷新持久化', async ({
    page,
  }) => {
    const warmPaper = getThemePreset('warm-paper')
    const blueprint = getThemePreset('cyanotype-blueprint')

    // 1. 浅色系统偏好默认解析为 2A（swiss-daylight）
    await page.emulateMedia({ colorScheme: 'light' })
    await openBlankCanvasWorkspace(page)

    const appShell = page.locator('.app-shell')
    const bgRect = page.locator('.canvas-frame svg [data-role="canvas-background"]')
    await expect(appShell).toHaveAttribute('data-theme', 'light')
    await expect(appShell).toHaveAttribute('data-preset', 'swiss-daylight')

    // 2. 在设置抽屉切换至浅色预设 warm-paper（1A）并校验画布底色联动
    const sidebar = page.getByRole('complementary', { name: '工作区导航' })
    await sidebar.getByRole('button', { name: '设置' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByTestId('theme-preset-warm-paper').click()

    await expect(appShell).toHaveAttribute('data-theme', 'light')
    await expect(appShell).toHaveAttribute('data-preset', 'warm-paper')
    await expect(bgRect).toHaveAttribute('fill', warmPaper.canvas.background)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // 3. 通过「更多 → 主题与外观」切换至深色预设 cyanotype-blueprint（5B）
    await openThemePicker(page)
    const popover = page.getByTestId('theme-picker-popover')
    await popover.getByTestId('theme-preset-cyanotype-blueprint').click()
    await expect(popover).toHaveCount(0)

    await expect(appShell).toHaveAttribute('data-theme', 'dark')
    await expect(appShell).toHaveAttribute('data-preset', 'cyanotype-blueprint')
    await expect(bgRect).toHaveAttribute('fill', blueprint.canvas.background)

    // 4. 校验亮暗快捷切换分别恢复各自记忆的预设
    await openThemePicker(page)
    await page
      .getByTestId('theme-picker-popover')
      .getByRole('radio', { name: '浅', exact: true })
      .click()
    await expect(appShell).toHaveAttribute('data-preset', 'warm-paper')
    await page
      .getByTestId('theme-picker-popover')
      .getByRole('radio', { name: '深', exact: true })
      .click()
    await expect(appShell).toHaveAttribute('data-preset', 'cyanotype-blueprint')
    await page.keyboard.press('Escape')

    // 5. 创建一个图形并导出 SVG，验证导出文件保真包含当前蓝图画布背景色
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)
    await openExportMenu(page)
    const [svgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const svgPath = await svgDownload.path()
    expect(svgPath).not.toBeNull()
    const svgContent = readFileSync(svgPath!, 'utf8')
    expect(svgContent).toContain(blueprint.canvas.background)

    // 6. 刷新页面后预设与画布底色完整持久化恢复
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(appShell).toHaveAttribute('data-theme', 'dark')
    await expect(appShell).toHaveAttribute('data-preset', 'cyanotype-blueprint')
    await expect(bgRect).toHaveAttribute('fill', blueprint.canvas.background)
  })

  test('@F2.9 独立炫彩展示页（Showcase）URL 与菜单入口进出、选主题直达且往返不丢画布', async ({
    page,
  }) => {
    // 1. 直接通过 ?view=showcase 打开独立炫彩展示页
    await page.goto('/?view=showcase')
    const showcase = page.getByTestId('showcase-page')
    await expect(showcase).toBeVisible()
    await expect(showcase.locator('.landing-aurora')).toHaveCount(3)
    await expect(showcase.locator('.gradient-text')).toBeVisible()

    // 2. 在展示页点击 obsidian-focus 主题预览卡直达工作台并应用主题
    await page.getByTestId('showcase-preset-obsidian-focus').click()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    const appShell = page.locator('.app-shell')
    await expect(appShell).toHaveAttribute('data-preset', 'obsidian-focus')
    await expect(appShell).toHaveAttribute('data-theme', 'dark')

    // 3. 在工作台创建模板画布，通过顶栏更多菜单重新进入展示页再返回，元素数量完好保留
    await page.getByTestId('template-flow').click()
    const elements = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(page.locator('.canvas-frame svg g[data-type="shape"]').first()).toBeVisible()
    const countBeforeShowcase = await elements.count()
    expect(countBeforeShowcase).toBeGreaterThan(1)

    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('open-showcase-menu-item').click()
    await expect(page.getByTestId('showcase-page')).toBeVisible()

    await page.getByTestId('showcase-enter-workspace').click()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(elements).toHaveCount(countBeforeShowcase)
  })

  test('@F2.10 专注无界模式（Zen Mode）菜单与 Ctrl+Shift+F 切换、HUD 交互及退出无损恢复布局', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const appShell = page.locator('.app-shell')

    // 1. 抽屉展开态下经「更多 → 专注」进入专注模式，再点击 HUD 退出精准恢复展开态
    await ensureRightDrawerOpen(page)
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('canvas-more-zen-item').click()
    await expect(appShell).toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('zen-hud')).toBeVisible()

    await page.getByTestId('exit-zen-mode-btn').click()
    await expect(appShell).not.toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('zen-hud')).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toBeVisible()

    // 2. 先收起抽屉，通过 Ctrl+Shift+F 进出专注模式，退出后维持收起态
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)

    await page.keyboard.press('Control+Shift+F')
    await expect(appShell).toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('zen-hud')).toBeVisible()

    await page.keyboard.press('Control+Shift+F')
    await expect(appShell).not.toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)

    // 3. 在专注模式内点击 HUD「展开 AI」直接退出专注并强制展开抽屉
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('canvas-more-zen-item').click()
    await expect(appShell).toHaveClass(/is-zen-mode/)
    await page.getByTestId('zen-open-agent-btn').click()
    await expect(appShell).not.toHaveClass(/is-zen-mode/)
    await expect(page.getByTestId('right-workbench')).toBeVisible()
  })
})
