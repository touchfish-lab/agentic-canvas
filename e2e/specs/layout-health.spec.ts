import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

test('行内编辑聚焦、静置体检和多选连续排版', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  const create = page.getByTestId('toolbar-create-rectangle')
  await create.dblclick()
  const card = page.locator('.canvas-frame g[data-type="shape"]').first()
  const handles = page.locator('[data-role="resize-handle"], [data-role="connection-port"]')
  await expect(handles).toHaveCount(8)
  await card.dblclick()
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeFocused()
  await expect(editor).toHaveCSS('outline-style', 'solid')
  await expect(editor).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(handles).toHaveCount(0)
  await editor.fill('体验反馈')
  await editor.press('Enter')
  await expect(handles).toHaveCount(8)

  await create.dblclick()
  await create.dblclick()
  const capsule = page.getByTestId('health-capsule')
  await expect(capsule).toHaveCount(0)
  await expect(capsule).toContainText('空白 2', { timeout: 4500 })

  await page.keyboard.press('ControlOrMeta+a')
  await page.getByTestId('selection-layout-toggle').click()
  const panel = page.getByTestId('selection-layout-popover')
  await expect(panel).toContainText('按住 Shift 点击可连续排版不收起')
  const bounds = await panel.boundingBox()
  const selected = await card.boundingBox()
  expect(bounds!.width).toBeLessThanOrEqual(240)
  expect(
    bounds!.x + bounds!.width <= selected!.x || bounds!.x >= selected!.x + selected!.width,
  ).toBe(true)
  for (const action of ['layout-align-left', 'layout-dist-y']) {
    await page.getByTestId(action).click({ modifiers: ['Shift'] })
    await expect(panel).toBeVisible()
  }
  await page.getByTestId('layout-match-width').click()
  await expect(panel).toHaveCount(0)
})
