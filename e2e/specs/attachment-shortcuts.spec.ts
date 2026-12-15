import { expect, test } from '@playwright/test'
import { ensureRightDrawerOpen, sendPromptInRightAgent } from '../helpers/workbench'

for (const [action, button] of [
  ['粘贴转图', 'launcher-pill-paste-to-diagram'],
  ['思维导图', 'launcher-pill-mindmap'],
  ['选区微调', 'quick-action-unify-style'],
  ['体检修复', 'health-capsule-fix'],
  ['抽屉推荐', 'suggestion'],
] as const) {
  test('@F4.9 ' + action + ' 只把共享草稿附件发进本轮', async ({ page }) => {
    await page.goto('/')
    if (action === '体检修复') await page.getByTestId('launcher-pill-flawed-order').click()
    if (action === '选区微调') {
      await page.getByTestId('toolbar-create-rectangle').dblclick()
      await page.locator('.canvas-frame [data-type="shape"]').first().click()
    }
    const bar = page.getByTestId(
      action === '体检修复' || action === '选区微调'
        ? 'command-bar-docked'
        : 'command-bar-launcher',
    )
    await bar.getByTestId('code-attachment').setInputFiles({
      name: 'reference.ts',
      mimeType: 'text/plain',
      buffer: Buffer.from('// ref-for-shortcut'),
    })
    await expect(bar.getByTitle('移除附件')).toContainText('reference.ts')
    const drawer = page.getByTestId('right-workbench')
    if (action === '抽屉推荐') {
      await ensureRightDrawerOpen(page)
      await drawer.getByRole('button', { name: '生成示例流程图' }).click()
    } else await page.getByTestId(button).click()
    await ensureRightDrawerOpen(page)
    const messages = drawer.locator('.user-bubble')
    await expect(messages.first()).toContainText('ref-for-shortcut')
    expect((await messages.first().textContent())?.match(/ref-for-shortcut/g)).toHaveLength(1)
    await expect(page.getByTitle('移除附件')).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: '发送', exact: true })).toBeVisible()
    await sendPromptInRightAgent(page, '继续说明')
    await expect(messages.last()).toContainText('继续说明')
    await expect(messages.last()).not.toContainText('ref-for-shortcut')
  })
}
