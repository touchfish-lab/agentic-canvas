import { test, expect } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

for (const frameCount of [0, 4]) {
  test(
    '@F1.4 全选 15 张同尺寸便签及 ' + frameCount + ' 个分区，重复排版仍保留标题并适配视口',
    async ({ page }) => {
      const title = {
        ...buildTextElement({ x: 30, y: 56 }, '团队头脑风暴'),
        size: { width: 900, height: 60 },
      }
      const cards = Array.from({ length: 15 }, (_, i) => ({
        ...buildShapeElement(
          { x: 54 + 360 * (i % 4), y: 202 + 220 * Math.floor(i / 4) },
          'rectangle',
          '主题 ' + i,
        ),
        size: { width: 220, height: 140 },
      }))
      const frames = Array.from({ length: frameCount }, (_, i) => ({
        ...buildShapeElement({ x: 24 + 360 * i, y: 136 }, 'rectangle', '分区 ' + i),
        size: { width: 290, height: 920 },
      }))
      const all = [title, ...cards, ...frames]
      await openSeededCanvasWorkspace(page, {
        document: {
          ...createEmptyCanvasDocument({ id: 'sticky-layout' }),
          elements: Object.fromEntries(all.map((n) => [n.id, n])),
        },
        transactions: [buildUserCreateTransaction(all)],
      })
      await page.keyboard.press('Control+a')
      const elements = page.locator('.canvas-frame [data-element-id]')
      await expect(elements).toHaveCount(all.length)
      const outside = () =>
        elements.evaluateAll((nodes) => {
          const stage = document.querySelector('.canvas-stage')!.getBoundingClientRect()
          return nodes.filter((n) => {
            const r = n.getBoundingClientRect()
            return (
              r.left < stage.left ||
              r.top < stage.top ||
              r.right > stage.right ||
              r.bottom > stage.bottom
            )
          }).length
        })
      const geometry = () =>
        elements.evaluateAll((nodes) =>
          nodes.map((n) => {
            const { x, y, width, height } = (n as SVGGElement).getBBox()
            return { id: n.getAttribute('data-element-id'), x, y, width, height }
          }),
        )
      let firstGrid: Awaited<ReturnType<typeof geometry>> | undefined
      for (const action of ['layout-match-size', 'layout-tidy-grid', 'layout-tidy-grid']) {
        await page.getByTestId('zoom-reset-btn').click()
        await expect(page.getByTestId('zoom-reset-btn')).toHaveText('100%')
        await expect.poll(outside).toBeGreaterThan(0)
        await page.getByTestId('selection-layout-toggle').click()
        const menu = page.getByTestId('selection-layout-popover')
        await expect(menu).toContainText('15 个节点 / 共 ' + all.length + ' 项')
        await page.getByTestId(action).click()
        await expect(menu).toHaveCount(0)
        await expect.poll(outside).toBe(0)
        const result = await geometry()
        for (const fixed of [title, ...frames])
          expect(result.find((n) => n.id === fixed.id)).toMatchObject({ ...fixed.position })
        const arranged = cards.map((card) => result.find((n) => n.id === card.id)!)
        expect(new Set(arranged.map((n) => n.x)).size).toBe(4)
        for (const [i, n] of arranged.entries()) {
          expect(n).toMatchObject({ ...cards[i]!.size })
          expect(n.y).toBeGreaterThan(title.position.y + title.size.height)
          const frame = frames[i % 4]
          if (!frame) continue
          expect(n.x).toBeGreaterThanOrEqual(frame.position.x)
          expect(n.x + n.width).toBeLessThanOrEqual(frame.position.x + frame.size.width)
          expect(n.y).toBeGreaterThanOrEqual(frame.position.y + 44)
          expect(n.y + n.height).toBeLessThanOrEqual(frame.position.y + frame.size.height)
        }
        if (action === 'layout-match-size') {
          arranged.forEach((n, i) => expect(n).toMatchObject({ ...cards[i]!.position }))
        } else {
          expect(arranged.some((n, i) => n.y !== cards[i]!.position.y)).toBe(true)
          if (firstGrid) expect(result).toEqual(firstGrid)
          firstGrid = result
        }
      }
    },
  )
}
