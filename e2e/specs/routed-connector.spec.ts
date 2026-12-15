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
    // 选中边时工具栏会引发二次适配，在同一个画板坐标系比较，避免混用动画的两帧。
    const box = await label.evaluate((node) => {
      const rect = node as SVGRectElement
      const { x, y, width, height } = rect.getBBox()
      return { x, y, width, height, surfaceTop: rect.ownerSVGElement!.viewBox.baseVal.y }
    })
    expect(box.y).toBeGreaterThanOrEqual(box.surfaceTop)
    const text = page.locator('[data-role="connector-label"]')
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
    const center = await editor.evaluate((node) => {
      const bounds = node.getBoundingClientRect()
      const svg = node.closest('.canvas-frame')!.querySelector('svg')!
      const point = new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      const { x, y } = point.matrixTransform(svg.getScreenCTM()!.inverse())
      return { x, y }
    })
    expect(Math.abs(center.x - box.x - box.width / 2)).toBeLessThan(2)
    expect(Math.abs(center.y - box.y - box.height / 2)).toBeLessThan(2)
    await editor.fill('已核验')
    await editor.press('Enter')
    await expect(text).toHaveText('已核验')
  })
}

test('@F1.5 竖排短间距双向边的文字和底色都不被卡片遮挡', async ({ page }) => {
  const a = buildShapeElement({ x: 360, y: 280 }, 'rectangle', '待审批')
  const b = buildShapeElement({ x: 360, y: 376 }, 'rectangle', '下一步')
  const all = [
    a,
    b,
    buildConnectorElement(a, b, 'bottom', 'top', '批准后继续处理'),
    buildConnectorElement(b, a, 'top', 'bottom', '驳回后退回审批处'),
  ]
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument({ id: 'short-edges' }),
      elements: Object.fromEntries(all.map((n) => [n.id, n])),
    },
    transactions: [buildUserCreateTransaction(all)],
  })
  await page.getByTestId('zoom-fit-btn').click()
  const labels = page.locator('[data-role="connector-label-group"]')
  await expect(labels).toHaveCount(2)
  await labels.first().hover()
  const collision = await labels.evaluateAll((groups) => {
    const boxes = Array.from(
      document.querySelectorAll('.canvas-frame [data-type="shape"]'),
      (node) => node.getBoundingClientRect(),
    )
    if (boxes.length !== 2) throw new Error('未找到两张待检卡片')
    return groups.some((group) => {
      const rect = group.getBoundingClientRect()
      const hit = boxes.some(
        (b) =>
          rect.left < b.right && rect.right > b.left && rect.top < b.bottom && rect.bottom > b.top,
      )
      boxes.push(rect)
      return hit
    })
  })
  expect(collision).toBe(false)
})
