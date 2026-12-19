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

async function requestApproval(page: Page, target: 'all' | 'edges' | 'middle' = 'all') {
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
  if (target === 'middle') {
    await page.locator('.canvas-frame [data-element-id="card1"]').click()
  }
  if (target === 'edges') {
    // 显式选中三条连线，独立于离线规划器对全图指令的识别。
    await page.keyboard.down('Shift')
    for (const [index, edge] of edges.entries()) {
      const path = page.locator('[data-element-id="' + edge.id + '"] [data-role="connector-hit"]')
      const midpoint = (line: SVGPathElement) => {
        const p = line
          .getPointAtLength(line.getTotalLength() / 2)
          .matrixTransform(line.getScreenCTM()!)
        return { x: p.x, y: p.y }
      }
      // 移开指针会解除双击保护，触发暂缓的内容适配。等视口重新布局后再取屏幕中点。
      const start = await path.evaluate(midpoint)
      await page.mouse.move(start.x, start.y)
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      )
      const point = await path.evaluate(midpoint)
      await page.mouse.click(point.x, point.y)
      const overlays = page.locator('[data-role="connector-selection-overlay"]')
      await expect(overlays).toHaveCount(index + 1)
      // 按当前连线的实际路径核对，避免错选另一条线时仅凭总数通过。
      const d = await path.getAttribute('d')
      await expect(overlays.locator('path:first-child[d="' + d + '"]')).toHaveCount(1)
    }
    await page.keyboard.up('Shift')
  }
  await sendPromptInRightAgent(page, target === 'all' ? '请清空全部元素' : '请删除选中的元素')
  const card = page.getByTestId('delete-guard')
  const drawer = page.getByRole('group', { name: '待执行改动' })
  const label = {
    all: '将删除 4 个元素 · 级联 3 条连线',
    edges: '将删除 3 条连线',
    middle: '将删除 1 个元素 · 级联 2 条连线',
  }[target]
  for (const entry of [card, drawer]) {
    await expect(entry).toBeVisible()
    await expect(entry).toContainText(label)
  }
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
    for (const data of [
      { repeat: true },
      { isComposing: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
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

test('@F4.7 查看轨迹时激活记录不批准，返回抽屉仍可取消', async ({ page }) => {
  const { card, drawer, rendered } = await requestApproval(page)
  await page.getByTestId('right-tab-audit').click()
  await expect(drawer).toHaveCount(0)
  const entry = page.getByTestId('audit-timeline').locator('[data-testid^="audit-entry-"]').first()
  await entry.focus()
  await expect(entry).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card).toBeVisible()
  await page.getByTestId('right-tab-agent').click()
  await drawer.getByRole('button', { name: '取消' }).click()
  await expect(card).toHaveCount(0)
  await expect(rendered).toHaveCount(7)
})

test('@F4.7 删除中间节点时画布与抽屉都区分节点和两条级联边', async ({ page }) => {
  const { card, drawer, rendered } = await requestApproval(page, 'middle')
  await drawer.getByRole('button', { name: '批准' }).click()
  await expect(card).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(rendered).toHaveCount(4)
  const expected = ['card0', 'card2', 'card3', 'edge2']
  const ids = () =>
    rendered.evaluateAll((items) =>
      items.map((item) => item.getAttribute('data-element-id')).sort(),
    )
  expect(await ids()).toEqual(expected)
  await page.reload()
  await expect(rendered).toHaveCount(4)
  expect(await ids()).toEqual(expected)
})

test('@F4.7 选中三条连线后按抽屉批准按钮，只删除连线', async ({ page }) => {
  const { card, drawer, rendered } = await requestApproval(page, 'edges')
  await expect(drawer).toContainText('将删除 3 条连线')
  await drawer.getByRole('button', { name: '批准' }).press('Enter')
  await expect(card).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(rendered).toHaveCount(4)
})

for (const onlyEdges of [false, true]) {
  test(
    '@F4.7 @F9.11 ' + (onlyEdges ? '纯连线' : '整图') + '确认条随抽屉和窗口变化，两处操作均可命中',
    async ({ page }) => {
      const { card, drawer, rendered } = await requestApproval(page, onlyEdges ? 'edges' : 'all')
      const check = async (width: number, height = 700) => {
        await page.setViewportSize({ width, height })
        await expect
          .poll(() =>
            card.evaluate((guard) => {
              const g = guard.getBoundingClientRect()
              const issues: string[] = []
              if (g.left < 0 || g.right > innerWidth || g.bottom > innerHeight || g.top < 0)
                issues.push('超出视口')
              const inline = document.querySelector('.inline-delete')
              for (const root of [guard, inline]) {
                if (!root) continue
                for (const b of root.querySelectorAll('button')) {
                  const r = b.getBoundingClientRect()
                  if (!b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
                    issues.push('无法点击' + b.textContent)
                }
              }
              const controls =
                '.shortcuts-hint-toast,.viewport-bar,.canvas-minimap,.minimap-collapsed-btn,.selection-toolbar,.floating-toolbar,.canvas-command-bar,.inline-delete,.right-tabs-bar,.right-tab-body'
              for (const el of document.querySelectorAll(controls)) {
                const r = el.getBoundingClientRect()
                if (
                  Math.min(g.right, r.right) > Math.max(g.left, r.left) &&
                  Math.min(g.bottom, r.bottom) > Math.max(g.top, r.top)
                )
                  issues.push(el.className)
              }
              return issues
            }),
          )
          .toEqual([])
      }
      for (const w of [1440, 1024, 820, 660]) await check(w)
      const handle = await page.locator('.right-resize-handle').boundingBox()
      expect(handle).not.toBeNull()
      const y = handle!.y + handle!.height / 2
      await page.mouse.move(handle!.x + handle!.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(handle!.x - 240, y, { steps: 8 })
      await page.mouse.up()
      await expect
        .poll(async () => (await page.locator('.right-resize-handle').boundingBox())!.x)
        .toBeLessThan(handle!.x)
      await check(660)
      await check(390)
      await check(320, 568)
      await page.getByTestId('drawer-close-btn').click()
      await expect(drawer).toHaveCount(0)
      await check(390)
      await page.getByTestId('minimap-toggle-btn').click()
      await check(390)
      await card.getByRole('button', { name: '取消' }).click()
      await expect(card).toHaveCount(0)
      await expect(rendered).toHaveCount(7)
    },
  )
}
