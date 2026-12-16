import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

test('@F2.15 键盘筛选画廊、套用季度路线图再一次撤销', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('template-gallery-open').click()
  const filter = (id: string) => page.getByTestId(`template-gallery-filter-${id}`)
  await filter('all').focus()
  for (const [key, id] of [
    ['End', 'mindmap'],
    ['ArrowDown', 'all'],
    ['ArrowUp', 'mindmap'],
    ['ArrowLeft', 'compare'],
    ['Home', 'all'],
    ['ArrowRight', 'flow'],
    ['ArrowDown', 'architecture'],
    ['ArrowRight', 'planning'],
  ] as const) {
    await page.keyboard.press(key)
    await expect(filter(id)).toBeFocused()
    await expect(filter(id)).toHaveAttribute('aria-checked', 'true')
    await expect(filter(id)).toHaveAttribute('tabindex', '0')
    await expect(page.locator('.template-gallery-filter[tabindex="0"]')).toHaveCount(1)
  }
  await expect(page.locator('.gallery-card')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('template-gallery-use-roadmap')).toBeFocused()
  await page.keyboard.press('Enter')
  const svg = page.locator('.canvas-frame svg').first()
  await expect(svg).toContainText('Q4 正式铺开')
  await expect(svg.locator('[data-element-id]')).toHaveCount(16)
  await expect(page.getByTestId('canvas-more-btn')).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(svg.locator('[data-element-id]')).toHaveCount(0)
  await expect(page.getByTestId('template-gallery-open')).toBeVisible()
})
