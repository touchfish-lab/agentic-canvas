import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'
test('帮助按动作和键位过滤，窄屏完整展示', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  await page.keyboard.press('?')
  const dialog = page.getByTestId('shortcuts-help-dialog')
  const rows = dialog.locator('tbody tr')
  const search = dialog.getByRole('searchbox')
  await search.fill('换行')
  await expect(rows).toHaveCount(1)
  await search.fill('enter')
  await expect(rows).toHaveCount(2)
  await search.fill('不存在')
  await expect(dialog).toContainText('未找到快捷键')
  await search.fill('')
  await expect(rows).toHaveCount(18)
  await page.setViewportSize({ width: 390, height: 700 })
  expect(
    await dialog.locator('.shortcuts-groups').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true)
  await search.press('Escape')
  await expect(dialog).toBeHidden()
})
