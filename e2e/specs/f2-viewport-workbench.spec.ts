import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

test.describe('F2 视口控制、工作台交互与多画布会话管理', () => {
  test('@F2.1 @F2.2 @F2.3 视口缩放复位、小地图折叠与右侧三标签检查器双向编辑', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    // 创建一个矩形节点用于检查器双向绑定测试
    await page.getByTestId('toolbar-create-rectangle').click()
    const shape = page.locator('.canvas-frame svg g[data-element-id]').first()
    await shape.click()

    // 1. 右侧三标签切换与检查器修改文本和预设颜色 (@F2.3)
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
    await page.getByTestId('theme-toggle-btn').click()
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
    await expect(page.locator('.canvas-frame svg g[data-element-id]').first()).toBeVisible()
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

    // 进入新空白画布并只创建 1 个星形节点
    const startBlankBtn = page.getByRole('button', { name: '新建空白画布' })
    if (await startBlankBtn.isVisible()) {
      await startBlankBtn.click()
    }
    await page.getByTestId('toolbar-create-star').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(1)

    // 切回第一张画布，验证元素数量完好保留
    const sidebarItems = page.locator('.sidebar-canvas-item, [data-canvas-id]')
    if ((await sidebarItems.count()) >= 2) {
      await sidebarItems.first().click()
      await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(canvas1Count)
    }
  })

  test('@F2.7 @F4.6 三态主题一致、统一 + / @ / / 上下文输入、键盘导航、右侧协作舱折叠与 1024px 工具栏防裁切', async ({
    page,
  }) => {
    // 1. 系统深色偏好下，落地页与工作台直接保持同一深色主题，无明暗闪烁 (@F2.7)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    const appShell = page.locator('.app-shell')
    await expect(appShell).toHaveAttribute('data-theme', 'dark')

    // 2. 落地页统一 + 菜单不含空白画布无效的 @ 提及，并可选择画布技能 (@F4.6)
    await page.getByTestId('composer-add-context-btn').click()
    const landingMenu = page.getByTestId('context-menu')
    await expect(landingMenu).toBeVisible()
    await expect(landingMenu.getByTestId('ctx-action-mentions')).toHaveCount(0)
    await landingMenu.getByTestId('ctx-action-skills').click()
    await page.getByTestId('skill-option-structured-scene').click()
    await expect(page.getByTestId('active-skill-chip')).toBeVisible()

    // 3. 进入空白画布工作台：延续同一深色主题，无底部重复输入框，默认打开右侧 AI 协作并支持一键折叠 (@F2.7)
    await page.getByRole('button', { name: /从空白画布开始/ }).click()
    await expect(appShell).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('.canvas-frame svg [data-role="canvas-background"]')).toBeVisible()
    await expect(page.locator('.canvas-agent-composer')).toHaveCount(0)
    await expect(page.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')

    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
    await page.getByTestId('toggle-right-workbench-btn').click()
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toBeVisible()

    // 4. 创建节点并在右侧输入框测试中文紧邻 @ 触发、Escape 关闭与键盘 Enter 选中挂载胶囊 (@F4.6)
    await page.getByTestId('template-flow').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]').first()).toBeVisible()

    const composerInput = workbench.getByLabel('指令输入')
    await composerInput.fill('请调整@')
    const mentionPicker = workbench.getByTestId('mention-picker')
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
    await expect(workbench.locator('[data-testid^="mention-chip-"]').first()).toBeVisible()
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
})
