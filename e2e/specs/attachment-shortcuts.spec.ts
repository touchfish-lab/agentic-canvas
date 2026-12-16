import { expect, test } from '@playwright/test'
import { ensureRightDrawerOpen, sendPromptInRightAgent } from '../helpers/workbench'

for (const [action, button] of [
  ['粘贴转图', 'launcher-pill-paste-to-diagram'],
  ['思维导图', 'launcher-pill-mindmap'],
  ['右键优化', 'canvas-context-optimize'],
  ['选区微调', 'quick-action-unify-style'],
  ['体检修复', 'health-capsule-fix'],
  ['抽屉推荐', 'suggestion'],
] as const) {
  test('@F4.9 ' + action + ' 只把共享草稿附件发进本轮', async ({ page }) => {
    if (action === '右键优化' || action === '体检修复') {
      await page.addInitScript(() => {
        const read = File.prototype.text
        File.prototype.text = async function () {
          if (this.name === 'reference.ts') {
            await new Promise<void>((resolve) =>
              window.addEventListener('release-test-file', () => resolve(), { once: true }),
            )
          }
          return read.call(this)
        }
      })
    }
    await page.goto('/')
    if (action === '体检修复') await page.getByTestId('launcher-pill-flawed-order').click()
    if (action === '选区微调' || action === '右键优化') {
      await page.getByTestId('toolbar-create-rectangle').dblclick()
      await page.locator('.canvas-frame [data-type="shape"]').first().click()
    }
    const bar = page.getByTestId(
      action === '体检修复' || action === '选区微调' || action === '右键优化'
        ? 'command-bar-docked'
        : 'command-bar-launcher',
    )
    await bar.getByTestId('code-attachment').setInputFiles({
      name: 'reference.ts',
      mimeType: 'text/plain',
      buffer: Buffer.from('// ref-for-shortcut'),
    })
    if (action === '右键优化') {
      await expect(bar.getByText('正在读取附件…')).toBeVisible()
      await page.locator('.canvas-frame [data-type="shape"]').first().click({ button: 'right' })
      const optimize = page.getByTestId(button)
      await expect(optimize).toBeDisabled()
      await page.evaluate(() => window.dispatchEvent(new Event('release-test-file')))
      await expect(optimize).toBeEnabled()
      await expect(optimize).toHaveAttribute('title', /reference.ts/)
    }
    if (action === '体检修复') {
      const fix = page.getByTestId(button)
      await expect(fix).toBeDisabled()
      await expect(page.getByTestId('health-capsule-dismiss')).toBeEnabled()
      await page.evaluate(() => window.dispatchEvent(new Event('release-test-file')))
      await expect(fix).toBeEnabled()
      await expect(fix).toHaveAttribute('title', /reference.ts/)
    }
    await expect(bar.getByTitle('移除附件')).toContainText('reference.ts')
    const drawer = page.getByTestId('right-workbench')
    if (action === '抽屉推荐') {
      await ensureRightDrawerOpen(page)
      await drawer.getByRole('button', { name: '生成示例流程图' }).click()
    } else await page.getByTestId(button).click()
    await ensureRightDrawerOpen(page)
    const messages = drawer.locator('.user-bubble')
    await expect(messages.first()).toContainText('ref-for-shortcut')
    if (action === '右键优化') {
      await expect(messages.first()).toContainText(
        /针对元素 .+：请优化当前选中元素的排版、配色与文字表达。/,
      )
    }
    expect((await messages.first().textContent())?.match(/ref-for-shortcut/g)).toHaveLength(1)
    await expect(page.getByTitle('移除附件')).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: '发送', exact: true })).toBeVisible()
    await sendPromptInRightAgent(page, '继续说明')
    await expect(messages.last()).toContainText('继续说明')
    await expect(messages.last()).not.toContainText('ref-for-shortcut')
  })
}

test('@F4.9 画布锁在点击前被接管时指令栏保留草稿，重新取得后才消费一次', async ({ page }) => {
  await page.goto('/')
  const bar = page.getByTestId('command-bar-launcher')
  const input = bar.getByRole('textbox')
  await input.fill('根据附件解释类型')
  await bar.getByTestId('code-attachment').setInputFiles({
    name: 'pending.ts',
    mimeType: 'text/plain',
    buffer: Buffer.from('// only-once-while-locked'),
  })
  const file = bar.getByTitle('移除附件')
  await expect(file).toContainText('pending.ts')
  const send = bar.getByRole('button', { name: '发送', exact: true })
  await expect(send).toBeEnabled()
  // 在同一拍写入租约并提交，覆盖组件还没收到下一次心跳的窄窗口。
  const key = await send.evaluate((button: HTMLButtonElement) => {
    const key = Object.keys(localStorage).find((key) =>
      key.startsWith('ac::canvas::agent-lock::v1::'),
    )
    if (!key) throw new Error('未检测到当前画布租约')
    localStorage.setItem(key, JSON.stringify({ owner: 'other-tab', expiresAt: Date.now() + 30000 }))
    button.click()
    return key
  })
  await expect(send).toBeDisabled()
  await expect(input).toHaveValue('根据附件解释类型')
  await expect(file).toBeVisible()
  await expect(page.locator('.user-bubble')).toHaveCount(0)
  await page.evaluate((key) => localStorage.removeItem(key), key)
  await expect(send).toBeEnabled()
  await send.click()
  await ensureRightDrawerOpen(page)
  const messages = page.getByTestId('right-workbench').locator('.user-bubble')
  await expect(messages).toHaveCount(1)
  await expect(messages.first()).toContainText('根据附件解释类型')
  await expect(messages.first()).toContainText('only-once-while-locked')
  await expect(page.getByTitle('移除附件')).toHaveCount(0)
})
