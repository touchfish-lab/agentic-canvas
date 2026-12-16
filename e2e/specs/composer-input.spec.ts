import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { ensureRightDrawerOpen, openSeededCanvasWorkspace } from '../helpers/workbench'

test.beforeEach(async ({ page }) => {
  const document = createEmptyCanvasDocument({ id: `composer-${crypto.randomUUID()}` })
  await openSeededCanvasWorkspace(page, { document })
})

for (const surface of ['破冰卡', '抽屉']) {
  for (const text of ['上下级/求助关系', '/不存在的技能']) {
    test(`@F4.9 ${surface}一次回车发送 ${text}`, async ({ page }) => {
      if (surface === '抽屉') await ensureRightDrawerOpen(page)
      const input = page.locator('textarea[data-agent-input]')
      const picker = page.getByTestId('skills-picker')
      await input.fill(text)
      if (text.startsWith('/')) await expect(picker).toContainText('未找到匹配的技能')
      else await expect(picker).toHaveCount(0)
      await input.press('Enter')
      await expect(picker).toHaveCount(0)
      await expect(page.locator('.user-bubble')).toHaveText([text])
    })
  }
}

test('@F4.6 合法技能接受方向键与 Tab，普通斜杠保留原文', async ({ page }) => {
  const input = page.locator('textarea[data-agent-input]')
  await input.fill('周六/周日 /')
  await input.press('ArrowDown')
  await input.press('Tab')
  await expect(page.getByTestId('active-skill-chip')).toContainText('流程与架构设计')
  await expect(input).toHaveValue('周六/周日')
  await input.fill('/audit')
  await input.press('Enter')
  await expect(page.getByTestId('active-skill-chip')).toContainText('画布体检并自动修复')
  await expect(page.locator('.user-bubble')).toHaveCount(0)
})

test('@F4.9 粘贴转图保留原文中的工具名，不附加内部指令', async ({ page }) => {
  const text = Array.from({ length: 95 }, (_, i) => `  ${i}. create_elements 的说明`).join('\n')
  await page.locator('textarea[data-agent-input]').fill(text)
  await page.getByTestId('launcher-pill-paste-to-diagram').click()
  const bubble = page.locator('.user-bubble')
  await bubble.getByRole('button', { name: '展开全部（共 95 行）' }).click()
  expect(await bubble.evaluate((el) => el.firstChild?.textContent)).toBe(
    `把以下内容转成结构图（流程 / 架构 / 导图择优）：${text}`,
  )
})

test('@F4.9 提及名称单行显示，选择器与模型按钮分开', async ({ page }) => {
  await page.getByTestId('launcher-pill-flawed-order').click()
  for (const drawer of [false, true]) {
    if (drawer) await ensureRightDrawerOpen(page)
    const input = page.locator('textarea[data-agent-input]')
    await input.fill('@待支付')
    const picker = page.getByTestId('mention-picker')
    await expect(picker).toBeVisible()
    const model = page.getByTestId('model-config-trigger')
    await expect(model).toBeVisible()
    const bottom = await picker.evaluate((el) => el.getBoundingClientRect().bottom)
    expect(bottom).toBeLessThanOrEqual(await model.evaluate((el) => el.getBoundingClientRect().top))
    await input.press('Enter')
    const chip = page.locator('[data-chip-source="manual"]')
    await expect(chip.locator('.ctx-chip-text')).toHaveText('待支付')
    await expect(chip.locator('.ctx-chip-text')).toHaveCSS('white-space', 'nowrap')
    await chip.getByRole('button').click()
  }
})
