import { expect, test, type Page } from '@playwright/test'
import { buildShapeElement } from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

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

async function openDragExample(page: Page) {
  // 场景 32 的手势在此布局中距两条参考线分别为 4 和 2 个画布单位。
  const card = buildShapeElement({ x: 510, y: 315 }, 'rectangle', '拖动我')
  const column = buildShapeElement({ x: 489, y: 100 }, 'rectangle', '同列')
  const row = buildShapeElement({ x: 830, y: 337 }, 'rectangle', '同行')
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument(),
      elements: { [card.id]: card, [column.id]: column, [row.id]: row },
    },
  })
  await page.getByTestId('zoom-reset-btn').click()
  await expect(page.getByTestId('zoom-reset-btn')).toHaveText('100%')
  // 百分比先显示目标值，等画框退出缩放过渡后再测量首像素位移。
  await expect(page.locator('.canvas-frame')).not.toContainClass('is-smooth-zoom')
  const node = page.locator('g[data-element-id="' + card.id + '"]')
  await node.hover()
  const box = (await node.boundingBox())!
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  await page.mouse.move(x, y)
  const position = () =>
    node.evaluate((el) => {
      const { x, y } = (el as SVGGElement).getBBox()
      return { x, y }
    })
  const saved = () =>
    page.evaluate(
      ({ id, key }) => {
        const session = JSON.parse(localStorage.getItem(key)!).sessions[0]
        return {
          position: session.document.elements[id].position,
          transactions: session.transactions.length,
        }
      },
      { id: card.id, key: SESSIONS_STORAGE_KEY },
    )
  return { x, y, position, saved }
}

test('@F1.3 主键拖动 (-25, 24) 命中双轴吸附，预览与提交一致', async ({ page }) => {
  const { x, y, position, saved } = await openDragExample(page)
  await page.mouse.down()
  await page.mouse.move(x - 25, y + 24)
  await expect(page.locator('[data-role="alignment-guide"]')).toHaveCount(2)
  const snapped = { x: 489, y: 337 }
  await expect.poll(position).toEqual(snapped)
  await page.mouse.up()
  await expect.poll(saved).toEqual({ position: snapped, transactions: 1 })
})

test('@F1.3 Alt 拖动首像素即跟手，快速松手提交完整位移', async ({ page }) => {
  const { x, y, position, saved } = await openDragExample(page)
  await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(x - 1, y + 1)
  await expect.poll(position).toEqual({ x: 509, y: 316 })
  await page.mouse.move(x - 25, y + 24)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await expect.poll(saved).toEqual({ position: { x: 485, y: 339 }, transactions: 1 })
})

test('@F1.3 从节点按中键起拖只平移视口，节点坐标和事务数不变', async ({ page }) => {
  const { x, y, position, saved } = await openDragExample(page)
  const frame = page.locator('.canvas-frame')
  const before = (await frame.boundingBox())!
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x - 69, y + 56, { steps: 5 })
  await page.mouse.up({ button: 'middle' })
  await expect.poll(() => frame.boundingBox()).toMatchObject({ x: before.x - 69, y: before.y + 56 })
  expect(await position()).toEqual({ x: 510, y: 315 })
  expect(await saved()).toEqual({ position: { x: 510, y: 315 }, transactions: 0 })
  await expect(page.getByRole('button', { name: '撤销' })).toBeDisabled()
})
