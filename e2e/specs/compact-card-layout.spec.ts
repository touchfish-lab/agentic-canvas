import { expect, test } from '@playwright/test'
import { createAppAssembly } from '../../src/app/assembly'
import { createCanvasStore } from '../../src/canvas/store'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

for (const sections of [
  { 衣物: 8, 厨房: 7, 书房: 8, 退租: 7 },
  { 周六: 6, 周日: 5 },
]) {
  const names = Object.keys(sections)
  test(`@F4.1 ${names.join('、')}：适应后标题和卡片保持分组`, async ({ page }) => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)
    const elements = Object.entries(sections).flatMap(([name, count], group) => [
      { kind: 'text', tempId: `tmp-title-${group}`, text: name },
      ...Array.from({ length: count }, (_, i) => ({
        kind: 'shape',
        tempId: `tmp-${group}-${i}`,
        text: `${name} · 第 ${i + 1} 项`,
        size: { width: 220, height: 110 },
      })),
    ])
    const result = await panelDeps.executeTool(
      { callId: 'sections', toolName: 'create_elements', input: { layout: 'grid', elements } },
      'sections',
    )
    if (!result.ok) throw new Error(result.message)
    await openSeededCanvasWorkspace(page, store.getSnapshot())
    await page.getByTestId('zoom-fit-btn').click()
    const zoom = await page.getByTestId('zoom-reset-btn').innerText()
    expect(Number.parseInt(zoom, 10)).toBeGreaterThanOrEqual(38)
    const labels = page.locator('.canvas-frame [data-role=element-label]')
    await expect(labels).toHaveCount(elements.length)
    const boxes = await labels.evaluateAll((nodes) =>
      nodes.map((node) => ({
        name: node.textContent!,
        ...node.getBoundingClientRect().toJSON(),
      })),
    )
    const titles = names.map((name) => boxes.find((box) => box.name === name)!)
    expect(new Set(titles.map((box) => box.top)).size).toBe(2)
    expect(new Set(titles.map((box) => box.left)).size).toBe(names.length / 2)
    for (const title of titles) {
      const group = boxes.filter((box) => box.name.startsWith(`${title.name} · `))
      expect(group).toHaveLength(
        elements.filter((el) => el.text.startsWith(`${title.name} · `)).length,
      )
      for (const card of group) {
        expect(card.left).toBeGreaterThanOrEqual(title.left - 1)
        expect(card.right).toBeLessThanOrEqual(title.right + 1)
        expect(card.top).toBeGreaterThan(title.bottom)
        for (const other of titles.filter((box) => box.top > title.top)) {
          expect(card.bottom).toBeLessThan(other.top)
        }
      }
    }
  })
}

test('@F4.1 更新菜谱后慢炖时间完整显示在卡片内', async ({ page }) => {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const card = {
    kind: 'shape',
    tempId: 'tmp-step',
    position: { x: 300, y: 200 },
    size: { width: 140, height: 54 },
    text: '第四步',
  }
  const created = await panelDeps.executeTool(
    { toolName: 'create_elements', callId: 'step', input: { elements: [card] } },
    'recipe',
  )
  if (!created.ok) throw new Error(created.message)
  const text = '第四步：砂锅慢炖\n加入番茄和牛腩\n放入土豆和调料\n转小火，盖盖慢炖约 90 分钟'
  const input = { updates: [{ elementId: created.affectedIds[0], text }] }
  const update = await panelDeps.executeTool(
    { toolName: 'update_elements', callId: 'cook', input },
    'recipe',
  )
  if (!update.ok) throw new Error(update.message)
  await openSeededCanvasWorkspace(page, store.getSnapshot())
  await page.getByTestId('zoom-reset-btn').click()
  const label = page.locator('.canvas-frame [data-role=element-label]')
  await expect(label).toContainText('慢炖约 90 分钟')
  const visible = await label.evaluate(async (el) => {
    await document.fonts.ready
    const box = el.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(el)
    return Array.from(range.getClientRects()).every(
      (r) => r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.right <= box.right + 1,
    )
  })
  expect(visible).toBe(true)
})
