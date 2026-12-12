import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

test.describe('右下角静默体检胶囊（#196）', () => {
  test('操作期间隐藏、停手 2.5s 后浮现并统计分类，hover 全选高亮，交给 AI 修复只带问题元素并出回执，零问题隐身', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 顶栏与命令面板中不再存在旧体检入口
    await expect(page.getByTestId('health-check-btn')).toHaveCount(0)
    await expect(page.getByTestId('health-popover')).toHaveCount(0)

    // 空画布破冰卡显示中，即使等待超过 2.5s 也不渲染体检胶囊
    await page.waitForTimeout(2700)
    await expect(page.getByTestId('health-capsule')).toHaveCount(0)

    // 载入「含逻辑漏洞的订单状态流」示例：刚落地（未满 2.5s）时不立刻出现
    await page.getByTestId('launcher-pill-flawed-order').click()
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect(page.getByTestId('health-capsule')).toHaveCount(0)

    // 持续移动或键盘操作未停手时不出现，停手满 2.5s 后右下角出现胶囊
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText(/检出 \d+ 处问题/)
    await expect(capsule).toContainText('孤立')
    await expect(capsule).toContainText('重叠')
    await expect(capsule).toContainText('空白')

    const signature = (await capsule.getAttribute('data-signature')) ?? ''
    const expectedProblemIds = signature.split(',').filter(Boolean).sort()
    expect(expectedProblemIds.length).toBeGreaterThan(0)

    // hover 胶囊：定位高亮圈覆盖全部问题元素（普通指针移动不重置空闲）
    await capsule.hover()
    const highlightedIds = await page
      .locator('.canvas-frame svg g[data-highlighted="true"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-element-id') ?? '').sort(),
      )
    expect(highlightedIds).toEqual(expectedProblemIds)

    // 拦截或通过抽屉用户消息与上下文核对：点击「交给 AI 修复」仅携带问题元素作为上下文提及
    await page.getByTestId('health-capsule-fix').click()

    // 修复结果走自动应用 + 原地改动回执，抽屉中只携带问题元素发出修复指令（不含健康节点）
    await expect(page.getByTestId('change-receipt')).toBeVisible({ timeout: 8_000 })
    await page.getByTestId('change-receipt-details').click()
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench).toBeVisible()
    const lastUserBubble = workbench.locator('.user-bubble').last()
    await expect(lastUserBubble).toContainText('体检画布并自动修复')
    await expect(lastUserBubble).toContainText('售后退款审核')
    await expect(lastUserBubble).toContainText('异常人工介入')
    await expect(lastUserBubble).not.toContainText('待支付')
    await expect(lastUserBubble).not.toContainText('已完成')

    // 切换到一张无结构问题的新画布（示例流程图）：停手超过 2.5s 仍不渲染任何体检胶囊 DOM
    await page.locator('.new-canvas-btn').click()
    const confirmNew = page.getByTestId('confirm-dialog-new-canvas-confirm')
    if (await confirmNew.isVisible()) {
      await confirmNew.click()
    }
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await page.waitForTimeout(2700)
    await expect(capsule).toHaveCount(0)
  })

  test('点击 × 后同签名本会话静默，新建孤立节点改变问题签名后再次停手 2.5s 复现', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await page.getByTestId('launcher-pill-flawed-order').click()
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()

    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    const initialSig = await capsule.getAttribute('data-signature')

    // 点击 ×：立即隐藏，同签名下即使停手 > 2.5s 也不再弹出
    await page.getByTestId('health-capsule-dismiss').click()
    await expect(capsule).toHaveCount(0)
    await page.waitForTimeout(2700)
    await expect(capsule).toHaveCount(0)

    // 新建一个孤立图形并写文字以跳过草稿宽限（立即定稿并改变问题签名）
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    const createdRect = page
      .locator('.canvas-frame svg g[data-element-id^="el-id-"][data-type="shape"]')
      .last()
    await expect(createdRect).toBeVisible()
    await createdRect.dblclick()
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toBeVisible()
    await editor.fill('新增孤立节点')
    await editor.press('Enter')

    // 问题集合变化后停手 2.5s，体检胶囊重新出现且签名不同
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    expect(await capsule.getAttribute('data-signature')).not.toBe(initialSig)
  })
})
