import { test, expect } from '@playwright/test'
import { ensureRightDrawerOpen, sendPromptInRightAgent } from '../helpers/workbench'

test('@F4.9 附加代码文件后可在对话展开全部 115 行', async ({ page }) => {
  await page.goto('/')
  await ensureRightDrawerOpen(page)
  const drawer = page.getByTestId('right-workbench')
  await drawer.getByTestId('composer-add-context-btn').click()
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: '附加代码 / 文本文件' }).click()
  const text = Array.from({ length: 115 }, (_, i) => '    // example ' + i).join('\n')
  await (
    await picker
  ).setFiles({ name: 'harness.ts', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(drawer.getByTitle('移除附件')).toContainText('harness.ts')
  await sendPromptInRightAgent(page, '请解释这段代码')
  const bubble = drawer.locator('.user-bubble').last()
  await expect(bubble).not.toContainText('example 114')
  await bubble.getByRole('button', { name: /展开全部/ }).click()
  expect(await bubble.textContent()).toContain(text)
})

for (const [name, total] of [
  ['赛程图', 30],
  ['路线图', 11],
  ['泳道图', 23],
] as const) {
  test('@F2.1 ' + name + '离线建图与适配', async ({ page }) => {
    await page.goto('/')
    await sendPromptInRightAgent(page, '生成' + name)
    const elements = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(elements).toHaveCount(total)
    await page.getByTestId('drawer-close-btn').click()
    await page.getByTestId('zoom-fit-btn').click()
    if (name !== '路线图') return
    await page.getByTestId('attribution-toggle-btn').click()
    const ai = page.getByTestId('attribution-filter-agent')
    await expect(ai).toContainText('11')
    await page.keyboard.press('Control+a')
    await page.getByTestId('selection-layout-toggle').click()
    await page.getByTestId('layout-tidy-grid').click()
    await expect(page.getByTestId('selection-layout-popover')).toHaveCount(0)
    await expect(ai).not.toContainText('11')
    await page.keyboard.press('Control+z')
    await expect(ai).toContainText('11')
  })
}

test('@F4.9 破冰卡附件随草稿进入抽屉，发送后不会带入下一轮', async ({ page }) => {
  await page.goto('/')
  const launcher = page.getByTestId('command-bar-launcher')
  await launcher.locator('textarea').fill('请解释文件')
  await launcher.getByTestId('code-attachment').setInputFiles({
    name: 'demo.ts',
    mimeType: 'text/plain',
    buffer: Buffer.from('// sample-329'),
  })
  await expect(launcher.getByTitle('移除附件')).toContainText('demo.ts')
  await ensureRightDrawerOpen(page)
  const drawer = page.getByTestId('right-workbench')
  await expect(drawer.getByTitle('移除附件')).toContainText('demo.ts')
  const input = drawer.locator('textarea[data-agent-input]')
  await expect(input).toHaveValue('请解释文件')
  await input.press('Enter')
  const bubble = drawer.locator('.user-bubble').last()
  await expect(bubble).toContainText('sample-329')
  await expect(page.getByTitle('移除附件')).toHaveCount(0)
  await sendPromptInRightAgent(page, '继续说明')
  await expect(bubble).toContainText('继续说明')
  await expect(bubble).not.toContainText('sample-329')
})
