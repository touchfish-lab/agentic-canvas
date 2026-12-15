import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

test('@F1.4 流向排版后一次撤销恢复所有节点', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('template-flow').click()
  const nodes = page.locator('.canvas-frame svg g[data-element-id][data-type="shape"]')
  await expect(nodes.first()).toBeVisible()
  const positions = () =>
    nodes.evaluateAll((items) =>
      items.map((item) => {
        const box = (item as SVGGraphicsElement).getBBox()
        return [item.getAttribute('transform'), box.x, box.y]
      }),
    )
  const before = await positions()
  await page.keyboard.press('Control+a')
  await page.getByTestId('selection-layout-toggle').click()
  await page.getByTestId('layout-flow-tb').click()
  await expect.poll(positions).not.toEqual(before)
  await page.keyboard.press('Control+z')
  await expect.poll(positions).toEqual(before)
})
