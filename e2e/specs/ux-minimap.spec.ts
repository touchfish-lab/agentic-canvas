import { test, expect } from '@playwright/test'
import { openBlankCanvasWorkspace, ensureRightDrawerOpen } from '../helpers/workbench'
test('小地图避让指令栏，拖动同步视口，释放后停止', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  await page.getByTestId('toolbar-create-rectangle').dblclick()
  await ensureRightDrawerOpen(page)
  await page.getByTestId('zoom-reset-btn').click()
  const map = page.locator('.minimap-svg')
  const frame = page.locator('.canvas-frame')
  // 抽屉开合会移动小地图。等目标位置稳定且可接收指针后再读拖动坐标。
  await map.hover({ position: { x: 60, y: 50 } })
  const box = (await map.boundingBox())!
  const bar = (await page.getByTestId('workbench-slot-command-bar').boundingBox())!
  expect(bar.x + bar.width).toBeLessThan(box.x)
  const view = map.locator('rect').last()
  expect(Number(await view.getAttribute('width'))).toBeLessThan(box.width)
  await page.mouse.down()
  const before = await frame.getAttribute('style')
  const x = await view.getAttribute('x')
  await page.mouse.move(box.x + 98, box.y + 70, { steps: 5 })
  await expect(frame).not.toHaveAttribute('style', before!)
  await expect(view).not.toHaveAttribute('x', x!)
  await page.mouse.move(box.x + 200, box.y + 70)
  await page.mouse.up()
  const final = await frame.getAttribute('style')
  await page.mouse.move(box.x + 30, box.y + 30)
  await expect(frame).toHaveAttribute('style', final!)
})
