import { expect, test, type Page } from '@playwright/test'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

async function requestApproval(page: Page, onlyEdges = false) {
  const cards = Array.from({ length: 4 }, (_, i) => ({
    ...buildShapeElement({ x: 90 + i * 265, y: 320 }, 'rectangle', '阶段' + i),
    id: 'card' + i,
  }))
  const edges = cards.slice(1).map((to, i) => ({
    ...buildConnectorElement(cards[i]!, to, 'auto', 'auto'),
    id: 'edge' + i,
  }))
  const items = [...cards, ...edges]
  const elements = Object.fromEntries(items.map((el) => [el.id, el]))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSeededCanvasWorkspace(page, {
    document: { ...createEmptyCanvasDocument({ id: 'guard-' + crypto.randomUUID() }), elements },
    transactions: [buildUserCreateTransaction(items)],
  })
  await ensureRightDrawerOpen(page)
  await page.getByTestId('zoom-fit-btn').click()
  if (onlyEdges) {
    // 显式选中三条连线，独立于离线规划器对全图指令的识别。
    await page.keyboard.down('Shift')
    for (const edge of edges) {
      const path = page.locator('[data-element-id="' + edge.id + '"] [data-role="connector-hit"]')
      const point = await path.evaluate((line: SVGPathElement) => {
        const p = line
          .getPointAtLength(line.getTotalLength() / 2)
          .matrixTransform(line.getScreenCTM()!)
        return { x: p.x, y: p.y }
      })
      await page.mouse.click(point.x, point.y)
    }
    await page.keyboard.up('Shift')
  }
  await sendPromptInRightAgent(page, onlyEdges ? '请删除选中的元素' : '请清空全部元素')
  const card = page.getByTestId('delete-guard')
  const drawer = page.getByRole('group', { name: '待执行改动' })
  await expect(card).toContainText(onlyEdges ? '将删除 3 条连线' : '将删除 4 个元素')
  await expect(drawer).toBeVisible()
  const rendered = page.locator('.canvas-frame [data-element-id]')
  return { card, drawer, rendered }
}

for (const target of ['画布', '抽屉']) {
  for (const key of ['Enter', 'Space']) {
    test(
      '@F4.7 ' + target + '取消按钮按 ' + key + ' 仅拒绝本轮，两个入口同步关闭',
      async ({ page }) => {
        const { card, drawer, rendered } = await requestApproval(page)
        const cancel = (target === '画布' ? card : drawer).getByRole('button', { name: '取消' })
        await cancel.focus()
        await expect(cancel).toBeFocused()
        await page.keyboard.press(key)
        await expect(card).toHaveCount(0)
        await expect(drawer).toHaveCount(0)
        await expect(page.getByTestId('right-workbench')).toContainText(/用户取消批量删除|拒绝/)
        await expect(rendered).toHaveCount(7)
        await page.reload()
        await expect(rendered).toHaveCount(7)
      },
    )
  }
}

test('@F4.7 在抽屉操作其他按钮不批准，非控件的单次 Enter 仍能确认', async ({ page }) => {
  const { card, drawer, rendered } = await requestApproval(page)
  await page.getByTestId('drawer-close-btn').press('Enter')
  await expect(drawer).toHaveCount(0)
  await expect(card).toBeVisible()
  await expect(rendered).toHaveCount(7)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    for (const data of [{ repeat: true }, { isComposing: true }]) {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...data }),
      )
    }
  })
  await expect(card).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(card).toHaveCount(0)
  await expect(rendered).toHaveCount(0)
})

test('@F4.7 选中三条连线后按抽屉批准按钮，只删除连线', async ({ page }) => {
  const { card, drawer, rendered } = await requestApproval(page, true)
  await expect(drawer).toContainText('将删除 3 条连线')
  await drawer.getByRole('button', { name: '批准' }).press('Enter')
  await expect(card).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(rendered).toHaveCount(4)
})
