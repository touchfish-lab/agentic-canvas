import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

for (const [entry, x, y] of [
  ['双击', 100, 240],
  ['工具栏', 1300, 8],
  ['右键菜单', -920, -160],
] as const) {
  test('@F1.5 @F2.1 ' + entry + '编辑绕行连线，编辑框跟随可见标签', async ({ page }) => {
    const nodes = [0, 250, 500].map((dx) =>
      buildShapeElement({ x: x + dx, y }, 'rectangle', '步骤' + dx),
    )
    const edge = buildConnectorElement(nodes[0]!, nodes[2]!, 'right', 'left', '通过')
    const all = [...nodes, edge]
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'route-test', title: '绕行连线' }),
        elements: Object.fromEntries(all.map((n) => [n.id, n])),
      },
      transactions: [buildUserCreateTransaction(all)],
    })
    await page.getByTestId('zoom-fit-btn').click()
    const label = page.locator('[data-role="connector-label-bg"]')
    await expect(label).toBeVisible()
    // 使用标签实际屏幕位置作基准，避免在测试中重算路径。
    const text = page.locator('[data-role="connector-label"]')
    await text.hover()
    const box = (await label.boundingBox())!
    const surface = (await page.locator('.canvas-frame').boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(surface.y)
    if (entry === '双击') await text.dblclick()
    else if (entry === '右键菜单') {
      await text.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '编辑文字' }).click()
    } else {
      await text.click()
      await page.getByTestId('connector-edit-label-btn').click()
    }
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toHaveValue('通过')
    const rect = (await editor.boundingBox())!
    expect(Math.abs(rect.x + rect.width / 2 - box.x - box.width / 2)).toBeLessThan(2)
    expect(rect.y).toBeLessThanOrEqual(box.y + 1)
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(box.y + box.height - 1)
    await editor.fill('已核验')
    await editor.press('Enter')
    await expect(text).toHaveText('已核验')
  })
}
