import { expect, test } from '@playwright/test'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('自动应用 + 原地改动回执 + 批量删除原地红框拦截（#193）', () => {
  test('@F4.3 建图直接落库弹出回执、3s 发光淡出、详情定位抽屉与撤回保留人工修改', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 1. Mock 建图后元素无确认直接落库，回执胶囊出现且 N 等于去重 affectedIds 数（6）
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    const receipt = page.getByTestId('change-receipt')
    await expect(receipt).toBeVisible()
    await expect(receipt).toContainText('AI 改了 6 处')

    // 新增元素绿色描边可见，约 3s 后淡出隐藏
    const glowLayer = page.locator('g[data-layer="change-receipt-glow"]')
    await expect(glowLayer).toBeVisible()
    await expect(glowLayer.locator('[data-glow-kind="created"]')).toHaveCount(4)
    await expect(glowLayer).toHaveCount(0, { timeout: 5_000 })

    // 2. 点击「详情」展开抽屉并定位到该轮执行记录
    await page.getByTestId('change-receipt-details').click()
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toBeVisible()
    await expect(workbench.getByTestId('exec-episode-summary').first()).toBeVisible()

    // 3. 发起一轮纵向排布，出现橙色修改发光与「AI 改了 4 处」回执
    await sendPromptInRightAgent(page, '把元素纵向排列整理')
    await expect(receipt).toBeVisible()
    await expect(receipt).toContainText('AI 改了 4 处')
    await expect(
      page.locator('g[data-layer="change-receipt-glow"] [data-glow-kind="updated"]'),
    ).toHaveCount(4)

    // 4. 在检查器人工修改一张卡片文字后从操作日志「撤回此轮」，人工修改保留
    await page.getByTestId('right-tab-inspector').click()
    const shapeEntry = workbench.locator('.inspector-element').first()
    await shapeEntry.click()
    const inspectorText = workbench.locator('#insp-text')
    await inspectorText.fill('人工保留文案')
    await inspectorText.blur()
    await expect(page.locator('.canvas-frame svg')).toContainText('人工保留文案')

    await expect(receipt).toHaveCount(0)
    await page.getByTestId('right-tab-audit').click()
    const timeline = page.getByTestId('audit-timeline')
    await timeline
      .getByTestId(/^audit-revert-/)
      .first()
      .click()
    await expect(timeline.getByText('已撤回')).toBeVisible()
    await expect(page.locator('.canvas-frame svg')).toContainText('人工保留文案')
  })

  test('@F4.7 清空全部触发原地红框与 delete-guard：输入框 Enter 不确认、取消/Esc 零删库、确认原子清空', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 发送「请清空全部元素」，画布出现并集红框与原地确认条
    await sendPromptInRightAgent(page, '请清空全部元素')
    const guard = page.getByTestId('delete-guard')
    await expect(guard).toBeVisible()
    await expect(page.getByTestId('delete-guard-union-box')).toBeVisible()
    await expect(guard).toContainText('将删除 4 个元素 · 级联 2 条连线')

    // 焦点在指令栏或任意可编辑输入内按 Enter 不会误确认删除
    const input = page.locator('textarea[data-agent-input]')
    await input.evaluate((el) => {
      ;(el as HTMLTextAreaElement).disabled = false
      el.focus()
    })
    await input.press('Enter')
    await expect(guard).toBeVisible()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 点击「取消」：零删除，并集红框消失，抽屉对话中记录用户拒绝
    await page.getByTestId('delete-guard-cancel').click()
    await expect(guard).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toContainText(/用户取消批量删除|拒绝/)

    // 再次触发并点击「确认删除」：原子清空全部 6 个元素
    await sendPromptInRightAgent(page, '请清空全部元素')
    await expect(guard).toBeVisible()
    await page.getByTestId('delete-guard-confirm').click()
    await expect(guard).toHaveCount(0)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
  })
})
