import { expect, test } from '@playwright/test'
import { sendPromptInRightAgent } from '../helpers/workbench'

test('离线箭头流程在生成期间沿水平方向增长，提交后保留步骤和方向', async ({ page }) => {
  await page.goto('/?streamGhostDelayMs=160')
  await page.locator('.canvas-stage').waitFor()
  await page.evaluate(() => {
    const probe = new MutationObserver(() => {
      const labels = Array.from(document.querySelectorAll('[data-ghost-kind="shape"] text'))
      if (labels.length < 2) return
      const xs = labels.map((label) => Number(label.getAttribute('x')))
      const row = labels.every((label) => label.getAttribute('y') === labels[0]!.getAttribute('y'))
      if (!row || xs.some((x, i) => i > 0 && x <= xs[i - 1]!))
        document.body.dataset.flowMisaligned = 'true'
      document.body.dataset.flowSteps = String(labels.length)
    })
    probe.observe(document.body, { subtree: true, childList: true })
  })
  await sendPromptInRightAgent(page, '流程图：下单→付款→发货')
  const nodes = page.locator('.canvas-frame svg [data-layer="nodes"] [data-element-id]')
  await expect(nodes).toHaveText(['下单', '付款', '发货'])
  await expect(page.locator('body')).toHaveAttribute('data-flow-steps', '3')
  await expect(page.locator('body')).not.toHaveAttribute('data-flow-misaligned', 'true')
  await expect(
    page.locator('.canvas-frame svg [data-role="connector-line"][marker-end]'),
  ).toHaveCount(2)
  await expect(page.locator('[data-role="streaming-ghost"]')).toHaveCount(0)
})
