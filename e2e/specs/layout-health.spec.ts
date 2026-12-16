import { expect, test } from '@playwright/test'
import { buildShapeElement } from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { openBlankCanvasWorkspace, openSeededCanvasWorkspace } from '../helpers/workbench'

test('全选矩形标题和十五张便签，标题独立于卡片尺寸和网格', async ({ page }) => {
  const title = {
    ...buildShapeElement({ x: 60, y: 20 }, 'rectangle', '下一代 AI 白板 · 15 个惊艳创意'),
    size: { width: 600, height: 110 },
  }
  const cards = Array.from({ length: 15 }, (_, i) => ({
    ...buildShapeElement(
      { x: (i % 5) * 240, y: 160 + Math.floor(i / 5) * 160 },
      'rectangle',
      `${i}`,
    ),
    size: { width: 220, height: 140 },
  }))
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument(),
      elements: Object.fromEntries([title, ...cards].map((node) => [node.id, node])),
    },
  })
  await page.keyboard.press('ControlOrMeta+a')
  for (const action of ['layout-match-width', 'layout-match-size', 'layout-tidy-grid']) {
    await page.getByTestId('selection-layout-toggle').click()
    await expect(page.getByTestId('selection-layout-popover')).toContainText('15 个节点 / 共 16 项')
    await page.getByTestId(action).click()
    const geometry = await page.locator('.canvas-frame g[data-element-id]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = (node as SVGGElement).getBBox()
        return { id: node.getAttribute('data-element-id'), x, y, width, height }
      }),
    )
    expect(geometry.find((n) => n.id === title.id)).toMatchObject({
      ...title.position,
      ...title.size,
    })
    const arranged = geometry.filter((n) => n.id !== title.id)
    expect(arranged).toHaveLength(15)
    for (const node of arranged) {
      expect(node).toMatchObject({ width: 220, height: 140 })
      expect(node.y).toBeGreaterThan(130)
    }
    expect(new Set(arranged.map((n) => n.x)).size).toBe(action === 'layout-tidy-grid' ? 4 : 5)
  }
})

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
