import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace, ensureRightDrawerOpen } from '../../helpers/workbench'

test.describe('精简导航与助手抽屉', () => {
  test('@F9.13 通过抽屉访问轨迹和属性，画布始终可用', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await expect(page.locator('.sidebar-nav .nav-item')).toHaveCount(0)
    await ensureRightDrawerOpen(page)
    for (const [id, label] of [
      ['audit', '轨迹'],
      ['inspector', '属性'],
      ['agent', 'AI 助手'],
    ] as const) {
      const tab = page.getByTestId('right-tab-' + id)
      await tab.click()
      await expect(tab).toContainText(label)
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('tab', { selected: true })).toHaveCount(1)
      if (id === 'audit') await expect(page.getByTestId('audit-timeline')).toBeInViewport()
      await expect(page.locator('.canvas-stage')).toBeVisible()
    }
  })
  test('@F9.13 在助手和全屏视图间切换并回到画布后草稿仍可编辑', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    const input = page.locator('textarea[data-agent-input]')
    await input.fill('整理本周计划')
    await ensureRightDrawerOpen(page)
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('整理本周计划')
    await input.fill('整理下周计划')
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('open-feed-view-menu-item').click()
    await expect(page.getByRole('heading', { name: 'AI 助手' })).toBeVisible()
    await expect(input).toHaveValue('整理下周计划')
    await page.getByTestId('feed-back-to-canvas').click()
    await page.getByTestId('command-bar-expand-pill').click()
    await expect(input).toHaveValue('整理下周计划')
    await expect(input).toBeEditable()
    await expect(page.getByTestId('right-workbench')).toHaveCount(0)
  })
  test('@F9.13 单击放置时预览跟随指针，Escape 取消，再次放置只创建一个图形', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    const tool = page.getByTestId('toolbar-create-rectangle')
    const nodes = page.locator('.canvas-frame svg g[data-element-id]')
    const preview = page.locator('[data-layer="create-placement-preview"]')
    await tool.click()
    await page.mouse.move(620, 340)
    await expect(preview).toBeVisible()
    await expect(nodes).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(tool).toHaveAttribute('aria-pressed', 'false')
    await expect(preview).toHaveCount(0)
    await tool.click()
    await page.mouse.click(620, 340)
    await expect(nodes).toHaveCount(1)
    const box = await nodes.locator('rect').first().boundingBox()
    expect(Math.abs(box!.x + box!.width / 2 - 620)).toBeLessThan(2)
    expect(Math.abs(box!.y + box!.height / 2 - 340)).toBeLessThan(2)
    await expect(tool).toHaveAttribute('aria-pressed', 'false')
  })
})
