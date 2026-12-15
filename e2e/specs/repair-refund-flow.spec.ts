import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

const steps = [
  ['申请退款', 420, 90],
  ['系统校验', 430, 180],
  ['风险评估', 450, 190],
  ['人工复核', 120, 300],
  ['补充材料', 130, 315],
  ['同意退款', 510, 470],
  ['驳回退款', 850, 380],
  ['流程结束', 425, 540],
] as const
const branches = [
  [0, 1, ''],
  [1, 2, '通过'],
  [1, 6, '无效'],
  [2, 3, '高风险'],
  [2, 5, '低风险'],
  [3, 5, '同意'],
  [3, 4, '补充'],
  [4, 1, '再次校验'],
  [5, 7, ''],
  [6, 7, ''],
] as const

for (const [axis, width, height] of [
  ['y', 180, 100],
  ['x', 180, 100],
  ['x', 220, 84],
  ['y', 300, 84],
] as const) {
  test(`@F7.2 退款流程修复保留分支、回环、箭头方向和标签净空（${axis}，${width}×${height}）`, async ({
    page,
  }) => {
    const cards = steps.map(([name, x, y], i) => ({
      ...buildShapeElement({ x, y }, i === 1 || i === 2 ? 'diamond' : 'rectangle', name),
      size: { width, height },
    }))
    const edges = branches.map(([from, to, text]) =>
      buildConnectorElement(
        cards[from]!,
        cards[to]!,
        axis === 'x' ? 'right' : 'bottom',
        axis === 'x' ? 'left' : 'top',
        text,
      ),
    )
    const all = [...cards, ...edges]
    await openSeededCanvasWorkspace(page, {
      document: {
        ...createEmptyCanvasDocument({ id: 'refund-flow' }),
        elements: Object.fromEntries(all.map((n) => [n.id, n])),
      },
      transactions: [buildUserCreateTransaction(all)],
    })
    await expect(page.getByTestId('health-capsule')).toContainText('重叠')
    await page.getByTestId('health-capsule-fix').click()
    await expect(page.getByTestId('change-receipt')).toBeVisible()
    await page.getByTestId('zoom-fit-btn').click()
    const zoom = await page.getByTestId('zoom-reset-btn').innerText()
    expect(parseFloat(zoom)).toBeGreaterThanOrEqual(45)
    const frame = page.locator('.canvas-frame')
    await expect(frame.locator('[data-element-id]')).toHaveCount(all.length)
    await expect(frame.locator('[data-role="connector-label"]')).toHaveCount(7)
    // 按实际 SVG 路径每 3px 采样，不复用业务端的碰撞函数，连圆角和标签绘制顺序一起检查。
    const result = await frame.evaluate(
      (canvas, { cards, edges, axis }) => {
        const item = (id: string) =>
          canvas.querySelector<SVGGElement>('[data-element-id="' + id + '"]')!
        const boxes = cards.map((id) => item(id).getBBox())
        const span = (key: 'x' | 'y', size: 'width' | 'height') =>
          Math.max(...boxes.map((b) => b[key] + b[size])) - Math.min(...boxes.map((b) => b[key]))
        const ratio = span('x', 'width') / span('y', 'height')
        const labels: DOMRect[] = []
        const errors: string[] = []
        const inside = (p: DOMPoint, r: DOMRect) =>
          p.x > r.x + 2 && p.x < r.x + r.width - 2 && p.y > r.y + 2 && p.y < r.y + r.height - 2
        const order = Array.from(
          canvas.querySelectorAll('[data-layer="connectors"] > [data-element-id]'),
          (el) => el.getAttribute('data-element-id'),
        )
        for (const [i, id] of order.entries()) {
          const edge = edges.find((n) => n.id === id)!
          const group = item(edge.id)
          const line = group.querySelector<SVGPathElement>('[data-role="connector-line"]')!
          const length = line.getTotalLength()
          const sample = (s: number) => line.getPointAtLength(s)
          if (
            sample(4)[axis] - sample(0)[axis] < 2 ||
            sample(length)[axis] - sample(length - 4)[axis] < 2
          )
            errors.push('箭头方向 ' + i)
          for (let s = 0; s < length; s += 3) {
            const p = sample(s)
            if (
              boxes.some(
                (b, k) => cards[k] !== edge.fromId && cards[k] !== edge.toId && inside(p, b),
              )
            ) {
              errors.push('穿越节点 ' + i)
              break
            }
            if (labels.some((b) => inside(p, b))) {
              errors.push('穿越已绘制标签 ' + i)
              break
            }
          }
          const bg = group.querySelector<SVGRectElement>('[data-role="connector-label-bg"]')
          if (bg) labels.push(bg.getBBox())
        }
        const rects = [...boxes, ...labels]
        rects.forEach((b, i) => {
          if (
            rects
              .slice(0, i)
              .some(
                (a) =>
                  a.x < b.x + b.width &&
                  a.x + a.width > b.x &&
                  a.y < b.y + b.height &&
                  a.y + a.height > b.y,
              )
          )
            errors.push('遮挡 ' + i)
        })
        return { ratio, errors, lines: order.length }
      },
      {
        cards: cards.map((c) => c.id),
        edges: edges.map(({ id, fromId, toId }) => ({ id, fromId, toId })),
        axis,
      },
    )
    expect(result.lines).toBe(edges.length)
    expect(result.ratio).toBeGreaterThanOrEqual(0.6)
    expect(result.ratio).toBeLessThanOrEqual(2.4)
    expect(result.errors).toEqual([])
  })
}
