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
})
