import { expect, test } from '@playwright/test'
import {
  buildConnectorElement,
  buildShapeElement,
} from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { openBlankCanvasWorkspace, openSeededCanvasWorkspace } from '../helpers/workbench'

for (const direction of ['lr', 'tb']) {
  test('@F1.4 十五步长链折行避让标题，一步撤销 ' + direction, async ({ page }) => {
    const title = {
      ...buildShapeElement({ x: 60, y: 20 }, 'rectangle', '流程标题'),
      size: { width: 600, height: 110 },
    }
    const cards = Array.from({ length: 15 }, (_, i) => ({
      ...buildShapeElement(
        { x: (i % 5) * 240, y: 160 + Math.floor(i / 5) * 160 },
        'rectangle',
        String(i),
      ),
      size: { width: 220, height: 140 },
    }))
    const edges = cards
      .slice(1)
      .map((card, i) => buildConnectorElement(cards[i]!, card, 'right', 'left'))
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument(),
        elements: Object.fromEntries([title, ...cards, ...edges].map((node) => [node.id, node])),
      },
    })
    const shapes = page.locator('.canvas-frame g[data-type="shape"]')
    await expect(shapes).toHaveCount(16)
    const positions = () =>
      shapes.evaluateAll((items) =>
        items.map((node) => {
          const { x, y } = (node as SVGGElement).getBBox()
          return { id: node.getAttribute('data-element-id'), x, y }
        }),
      )
    const before = await positions()
    await page.keyboard.press('ControlOrMeta+a')
    await page.getByTestId('selection-layout-toggle').click()
    await page.getByTestId('layout-flow-' + direction).click()
    await expect.poll(positions).not.toEqual(before)
    const after = await positions()
    expect(after.find((node) => node.id === title.id)).toMatchObject({ ...title.position })
    expect(after.filter((node) => node.id !== title.id).every((node) => node.y > 130)).toBe(true)
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(positions).toEqual(before)
  })
}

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
