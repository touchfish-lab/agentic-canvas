import { test, expect } from '@playwright/test'
import type { CanvasDocument } from '../../src/shared/element'
import type { AttributedTransaction } from '../../src/shared/transaction'
import { inspectCanvasDocument } from '../../src/tools/insights/rule-engine'
import {
  makeDoc,
  makeShape,
  makeConnector,
  regressions,
} from '../../src/tools/__tests__/fixtures/health-regressions'
import { openSeededCanvasWorkspace, SESSIONS_STORAGE_KEY } from '../helpers/workbench'

// 与 #362 的截图逐一核对。命中列表在规则单测中断言，这里验证工作台实际显示并保留截图。
for (const { name, elements, expected } of regressions) {
  test(name + ' 适应视图与静置体检', async ({ page }, info) => {
    await openSeededCanvasWorkspace(page, { document: makeDoc(elements), title: name })
    await page.getByTestId('zoom-fit-btn').click()
    for (const element of elements.filter((e) => e.type === 'shape')) {
      await expect(page.locator('[data-element-id="' + element.id + '"]').first()).toBeVisible()
    }
    // 体检胶囊需要连续空闲 2.5 秒，不能在尚未执行体检时判定为零告警。
    await page.waitForTimeout(3000)
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toHaveCount(expected.length ? 1 : 0)
    await info.attach(name, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })
}

test('穿卡与孤立同时出现时，单项修复只排版，不给被遮挡卡片补线', async ({ page }) => {
  const start = makeShape('start', '起点', 60, 100)
  const end = makeShape('end', '终点', 310, 100)
  const blocked = { ...makeShape('blocked', '备注卡', 190, 110), size: { width: 60, height: 60 } }
  const other = makeShape('other', '旁注', 860, 320)
  const line = makeConnector('line', start.id, end.id)
  await openSeededCanvasWorkspace(page, { document: makeDoc([start, end, blocked, other, line]) })
  await page.getByTestId('health-capsule-expand').click()
  const item = page.locator('[data-issue-kind="overlapping-nodes"]')
  await expect(item).toContainText('穿过')
  await expect(page.locator('[data-issue-kind="isolated-node"]')).toBeVisible()
  await item.hover()
  const selected = page.locator('.canvas-frame svg g[data-highlighted="true"]')
  await expect
    .poll(() =>
      selected.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-element-id')).sort()),
    )
    .toEqual(['blocked', 'line', 'start'])
  await item.getByTestId('health-issue-ai').click()
  await expect(page.getByTestId('change-receipt')).toBeVisible()
  const saved = () =>
    page.evaluate((key) => {
      const session = JSON.parse(localStorage.getItem(key)!).sessions[0] as {
        document: CanvasDocument
        transactions: AttributedTransaction[]
      }
      return session
    }, SESSIONS_STORAGE_KEY)
  await expect.poll(async () => (await saved()).transactions.length).toBe(1)
  const { document, transactions } = await saved()
  const { elements } = document
  expect(Object.keys(elements).sort()).toEqual(['blocked', 'end', 'line', 'other', 'start'])
  expect(elements.line).toMatchObject({ ...line })
  expect(elements.other).toMatchObject({ ...other })
  const changes = transactions[0]!.operations
  expect(changes.length).toBeGreaterThan(0)
  expect(
    changes.every(
      (op) => op.kind === 'update' && ['start', 'end', 'blocked'].includes(op.elementId),
    ),
  ).toBe(true)
  const findings = inspectCanvasDocument(document).findings
  expect(findings.map((f) => f.kind)).not.toContain('overlapping-elements')
  expect(findings.find((f) => f.kind === 'isolated-node')?.elementIds).toContain('blocked')
})
