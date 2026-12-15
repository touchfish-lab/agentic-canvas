import { expect, test, type Page } from '@playwright/test'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../src/canvas/interactions/userTransactions'
import { createEmptyCanvasDocument, type CanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
  SESSIONS_STORAGE_KEY,
} from '../helpers/workbench'

async function openFlow(page: Page, count: number) {
  const cards = Array.from({ length: count }, (_, i) => ({
    ...buildShapeElement(
      { x: 80 + (i % 4) * 220, y: 60 + Math.floor(i / 4) * 156 },
      'rectangle',
      '阶段' + i,
    ),
    id: 'card' + i,
  }))
  const edges = cards.slice(1).map((to, i) => ({
    ...buildConnectorElement(cards[i]!, to, 'auto', 'auto'),
    id: 'edge' + i,
  }))
  const all = [...cards, ...edges]
  const elements = Object.fromEntries(all.map((el) => [el.id, el]))
  await openSeededCanvasWorkspace(page, {
    document: {
      ...createEmptyCanvasDocument({ id: 'connector-only-' + crypto.randomUUID() }),
      elements,
    },
    transactions: [buildUserCreateTransaction(all)],
  })
  const rendered = page.locator('.canvas-frame svg g[data-element-id]')
  await expect(rendered).toHaveCount(all.length)
  const stored = () =>
    page.evaluate((key) => {
      const data = JSON.parse(localStorage.getItem(key)!) as {
        activeId: string
        sessions: { id: string; document: CanvasDocument }[]
      }
      return data.sessions.find((s) => s.id === data.activeId)?.document.elements
    }, SESSIONS_STORAGE_KEY)
  return { rendered, stored, elements, nodes: Object.fromEntries(cards.map((el) => [el.id, el])) }
}

test('@F4.7 @F5.2 只删连线的审批可取消，确认后保留原卡片，刷新后撤回此轮复原', async ({ page }) => {
  const { rendered, stored, elements, nodes } = await openFlow(page, 16)
  const guard = page.getByTestId('delete-guard')
  await sendPromptInRightAgent(page, '请删除全部连线')
  await expect(guard).toContainText('15 条连线')
  await expect(guard).not.toContainText('16 个元素')
  await page.getByTestId('delete-guard-cancel').click()
  await expect(guard).toHaveCount(0)
  await expect(page.getByTestId('right-workbench')).toContainText(/用户取消批量删除|拒绝/)
  await expect(rendered).toHaveCount(31)
  await expect.poll(stored).toEqual(elements)

  await sendPromptInRightAgent(page, '移除所有连线')
  await expect(guard).toContainText('15 条连线')
  await page.getByTestId('delete-guard-confirm').click()
  await expect(guard).toHaveCount(0)
  await expect(rendered).toHaveCount(16)
  await expect.poll(stored).toEqual(nodes)

  await page.reload()
  await expect(rendered).toHaveCount(16)
  await ensureRightDrawerOpen(page)
  await page
    .getByTestId('exec-episode-summary')
    .last()
    .getByRole('button', { name: '撤回此轮' })
    .click()
  await expect(rendered).toHaveCount(31)
  await expect.poll(stored).toEqual(elements)
})

test('@F4.7 单条连线在审批阈值以下也只删除连线，不删除端点', async ({ page }) => {
  const { rendered, stored, nodes } = await openFlow(page, 2)
  await sendPromptInRightAgent(page, '清空连线')
  await expect(rendered).toHaveCount(2)
  await expect(page.getByTestId('delete-guard')).toHaveCount(0)
  await expect.poll(stored).toEqual(nodes)
})

test('@F4.7 颜色与方向限定不应删除两个端点或生成审批，刷新后文档不变', async ({ page }) => {
  const { rendered, stored, elements } = await openFlow(page, 2)
  const drawer = page.getByTestId('right-workbench')
  for (const [index, request] of ['删除所有红线', '移除所有指向终点的边'].entries()) {
    await sendPromptInRightAgent(page, request)
    await expect(drawer.getByText(/无法确定要删除哪些连线/)).toHaveCount(index + 1)
    await expect(rendered).toHaveCount(3)
    await expect(page.getByTestId('delete-guard')).toHaveCount(0)
    await expect(page.getByTestId('exec-episode-summary')).toHaveCount(0)
    await expect.poll(stored).toEqual(elements)
  }
  await page.reload()
  await expect(rendered).toHaveCount(3)
  await expect.poll(stored).toEqual(elements)
})
