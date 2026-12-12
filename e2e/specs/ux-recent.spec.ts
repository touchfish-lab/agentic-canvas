import { test, expect } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'
test('按标题筛选最近画布，空结果可恢复，键盘切换后恢复全部', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  const title = page.getByTestId('canvas-title')
  for (const name of ['UX 评审', 'UX 原型', '周报']) {
    await title.click()
    await page.getByLabel('重命名画布', { exact: true }).fill(name)
    await page.keyboard.press('Enter')
    if (name !== '周报') await page.locator('.new-canvas-btn').click()
  }
  const search = page.getByLabel('筛选最近画布')
  await search.fill('找不到')
  await search.press('Enter')
  await expect(title).toHaveText('周报')
  await expect(page.locator('.clear-all-btn')).toBeDisabled()
  await search.press('Escape')
  const items = page.getByTestId('recent-canvas-item')
  await expect(items).toHaveCount(3)
  await search.fill(' ux ')
  await expect(items).toHaveCount(2)
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(title).toHaveText('UX 评审')
  await expect(items).toHaveCount(3)
})
