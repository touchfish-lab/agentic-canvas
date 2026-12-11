/**
 * 统一画布指令栏（issue #192）真机 E2E 冒烟与验收用例：
 * 1) 空画布显示居中破冰卡（command-bar-launcher），添加元素后切换为底部常驻（command-bar-docked），清空后恢复；
 *    全应用任意状态仅存在 1 个 Agent 文本输入框（textarea[data-agent-input] === 1）；
 * 2) 破冰卡粘贴文本提交在 Mock 模式下完成一轮建图；
 * 3) 点击「打开示例：含逻辑漏洞的订单状态流」写入订单状态流并切到底部形态；
 * 4) 框选 3 个元素生成 3 个选区 Chip，提交后上下文携带这 3 个元素引用；取消选择后自动 Chip 移除、手动 @ Chip 保留；
 * 5) 选区工具条不再有独立就地 AI 气泡，点击 AI 按钮聚焦统一指令栏；
 * 6) 窄视口 660×700 且抽屉展开到 520px 时，指令栏与快捷键提示不重叠且都可点。
 */

import { expect, test } from '@playwright/test'
import { ensureRightDrawerOpen, openBlankCanvasWorkspace } from '../helpers/workbench'

test.describe('统一画布指令栏（#192）', () => {
  test('@F4.9 空画布破冰卡与底部常驻切换、全应用唯一 Agent 输入框与粘贴建图', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    // 1. 0 元素显示居中破冰卡，全应用仅 1 个 Agent textarea
    const launcher = page.getByTestId('command-bar-launcher')
    await expect(launcher).toBeVisible()
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    // 展开右侧「对话与审计」抽屉：抽屉只读无输入框，全应用仍只有 1 个 Agent textarea
    await ensureRightDrawerOpen(page)
    await expect(
      page.getByTestId('right-workbench').locator('textarea[data-agent-input]'),
    ).toHaveCount(0)
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    // 2. 添加 1 个元素 → 切换为底部常驻形态；删除后恢复破冰卡
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect(page.getByTestId('command-bar-launcher')).toHaveCount(0)
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    await page.keyboard.press('Delete')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
    await expect(page.getByTestId('command-bar-launcher')).toBeVisible()
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    // 3. 破冰卡粘贴框提交多行 PRD 文本在 Mock 模式下完成一轮建图
    const input = launcher.locator('textarea[data-agent-input]')
    await input.fill('1. 用户提交订单并校验库存\n2. 库存充足则扣款发货\n3. 库存不足则提示缺货')
    await input.press('Enter')

    await expect(page.locator('.canvas-frame svg g[data-element-id]').first()).toBeVisible()
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect(page.getByTestId('right-workbench')).toContainText('已创建')
  })

  test('@F4.9 框选 3 个元素生成 3 个选区 Chip，示例检出全部三类体检问题，取消选择保留手动 @ Chip，无独立就地 AI 气泡', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    // 通过破冰卡「打开示例：含逻辑漏洞的订单状态流」载入示例画布
    await page.getByTestId('launcher-pill-flawed-order').click()
    const commandBar = page.getByTestId('command-bar-docked')
    await expect(commandBar).toBeVisible()
    await expect(page.locator('.canvas-frame svg')).toContainText('待支付')
    await expect(page.locator('.canvas-frame svg')).toContainText('售后退款审核')

    // 校验顶栏体检面板检出全部 3 类逻辑瑕疵（isolated-node / overlapping-nodes / empty-shape）
    await page.getByTestId('health-check-btn').click()
    const healthPopover = page.getByTestId('health-popover')
    await expect(healthPopover).toBeVisible()
    await expect(healthPopover.locator('[data-issue-kind="isolated-node"]').first()).toBeVisible()
    await expect(
      healthPopover.locator('[data-issue-kind="overlapping-nodes"]').first(),
    ).toBeVisible()
    await expect(healthPopover.locator('[data-issue-kind="empty-shape"]').first()).toBeVisible()
    // 关闭体检弹层继续选区验证
    await page.getByTestId('health-check-btn').click()
    await expect(healthPopover).toHaveCount(0)

    // 校验全部示例节点经视口适配后完整落在舞台可视区内（不只是首个图形左上角）
    const stageBox = await page.locator('.canvas-stage').boundingBox()
    expect(stageBox).not.toBeNull()
    const sampleShapeBoxes = await page
      .locator('.canvas-frame svg g[data-element-id][data-type="shape"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect()
          return { x: box.x, y: box.y, right: box.right, bottom: box.bottom }
        }),
      )
    expect(sampleShapeBoxes.length).toBeGreaterThanOrEqual(5)
    for (const box of sampleShapeBoxes) {
      expect(box.x).toBeGreaterThanOrEqual(stageBox!.x - 2)
      expect(box.y).toBeGreaterThanOrEqual(stageBox!.y - 2)
      expect(box.right).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 2)
      expect(box.bottom).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 2)
    }

    // 先手动通过 @ 添加 1 个元素 Chip
    const shapes = page.locator('.canvas-frame svg g[data-element-id][data-type="shape"]')
    const shapeIds: string[] = []
    for (let i = 0; i < 4; i += 1) {
      shapeIds.push((await shapes.nth(i).getAttribute('data-element-id'))!)
    }
    const [manualId, selId1, selId2, selId3] = shapeIds as [string, string, string, string]

    const input = commandBar.locator('textarea[data-agent-input]')
    await input.fill('@')
    const picker = commandBar.getByTestId('mention-picker')
    await expect(picker).toBeVisible()
    await picker.getByTestId(`mention-option-${manualId}`).click()
    await expect(commandBar.getByTestId(`mention-chip-${manualId}`)).toBeVisible()

    // Shift 多选 3 个图形元素 → 指令栏出现 3 个选区 Chip，选区工具条无独立就地 AI 气泡
    await shapes.nth(1).click()
    await shapes.nth(2).click({ modifiers: ['Shift'] })
    await shapes.nth(3).click({ modifiers: ['Shift'] })

    await expect(commandBar.getByTestId(`selection-chip-${selId1}`)).toBeVisible()
    await expect(commandBar.getByTestId(`selection-chip-${selId2}`)).toBeVisible()
    await expect(commandBar.getByTestId(`selection-chip-${selId3}`)).toBeVisible()
    await expect(commandBar.getByTestId('command-bar-quick-actions')).toBeVisible()

    const toolbar = page.getByTestId('selection-toolbar')
    await expect(toolbar).toBeVisible()
    await expect(toolbar.getByTestId('selection-inline-ai-toggle')).toHaveCount(0)
    await expect(page.getByTestId('selection-inline-ai-panel')).toHaveCount(0)

    // 点击选区工具条 AI 按钮聚焦底部统一指令栏
    await toolbar.getByTestId('selection-ask-ai').click()
    await expect(input).toBeFocused()

    // 取消选择：3 个自动选区 Chip 移除，手动 @ Chip 保留
    await page.locator('[data-role="canvas-background"]').click({ position: { x: 20, y: 20 } })
    await expect(commandBar.getByTestId(`selection-chip-${selId1}`)).toHaveCount(0)
    await expect(commandBar.getByTestId(`selection-chip-${selId2}`)).toHaveCount(0)
    await expect(commandBar.getByTestId(`selection-chip-${selId3}`)).toHaveCount(0)
    await expect(commandBar.getByTestId(`mention-chip-${manualId}`)).toBeVisible()

    // 重新选中 3 个元素并提交，确认发送的上下文包含这 3 个元素
    await shapes.nth(1).click()
    await shapes.nth(2).click({ modifiers: ['Shift'] })
    await shapes.nth(3).click({ modifiers: ['Shift'] })
    await expect(commandBar.getByTestId(`selection-chip-${selId1}`)).toBeVisible()
    await expect(commandBar.getByTestId(`selection-chip-${selId2}`)).toBeVisible()
    await expect(commandBar.getByTestId(`selection-chip-${selId3}`)).toBeVisible()

    await ensureRightDrawerOpen(page)
    await input.fill('解释这几个节点的关系')
    await input.press('Enter')

    const drawer = page.getByTestId('right-workbench')
    await expect(drawer).toContainText('针对提及的 4 个画布元素')
  })

  test('@F4.9 窄视口且抽屉展开到 520 时指令栏与快捷键提示不重叠且都可点', async ({ page }) => {
    await page.setViewportSize({ width: 660, height: 700 })
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)

    // 拖拽抽屉左侧分隔条把宽度拉到上限 520px
    const handle = page.locator('.right-resize-handle')
    const handleBox = await handle.boundingBox()
    expect(handleBox).not.toBeNull()
    const gripY = handleBox!.y + 100
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, gripY)
    await page.mouse.down()
    // 一次性拖过上限：分隔条会随抽屉左移，但 pointermove 监听挂在 window 上，
    // 鼠标移出把手后仍能继续收到事件并夹到 520px 上限
    await page.mouse.move(handleBox!.x - 600, gripY, { steps: 10 })
    await page.mouse.up()
    const drawerBox = await page.getByTestId('right-workbench').boundingBox()
    expect(drawerBox).not.toBeNull()
    expect(drawerBox!.width).toBeGreaterThanOrEqual(500)
    expect(
      await page
        .getByTestId('workspace-body')
        .evaluate((node) => node.style.getPropertyValue('--workbench-drawer-inset')),
    ).toBe(`${drawerBox!.width}px`)

    // 破冰卡与底部常驻两种形态都要检查（窄屏宽度下界 280px 生效）
    const slot = page.getByTestId('workbench-slot-command-bar')
    const hint = page.getByTestId('shortcuts-hint-toast')
    await expect(hint).toBeVisible()
    const overlaps = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ): boolean =>
      a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

    for (const commandBarId of ['command-bar-launcher', 'command-bar-docked']) {
      if (commandBarId === 'command-bar-docked') {
        await page.getByTestId('toolbar-create-rectangle').click()
      }
      const commandBar = page.getByTestId(commandBarId)
      await expect(commandBar).toBeVisible()
      const [slotBox, hintBox, drawerBox] = await Promise.all([
        slot.boundingBox(),
        hint.boundingBox(),
        page.getByTestId('right-workbench').boundingBox(),
      ])
      expect(slotBox).not.toBeNull()
      expect(hintBox).not.toBeNull()
      // 宽屏保留 280px 下界；抽屉展开到 520 时可用区仅剩约 140px，按 CSS 的下界兜底只能取可用区 - 24px
      expect(slotBox!.width).toBeGreaterThanOrEqual(
        Math.min(
          280,
          (await page.getByTestId('workspace-body').boundingBox())!.width - drawerBox!.width - 24,
        ),
      )
      // 抽屉以浮层覆盖舞台右侧，指令栏与快捷键提示都应留在未被抽屉遮挡的区域内
      const visibleRightEdge = drawerBox!.x
      expect(slotBox!.x + slotBox!.width).toBeLessThanOrEqual(visibleRightEdge + 2)
      expect(hintBox!.x + hintBox!.width).toBeLessThanOrEqual(visibleRightEdge + 2)
      expect(overlaps(slotBox!, hintBox!)).toBe(false)

      // 指令栏输入框与快捷键提示的两个按钮都必须可点（命中自身而非被上层遮挡）
      const hitTargets = await page.evaluate(() => {
        const resolve = (selector: string) => {
          const node = document.querySelector(selector)
          if (node === null) return null
          const box = node.getBoundingClientRect()
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          return hit === node || node.contains(hit)
        }
        return {
          input: resolve('textarea[data-agent-input]'),
          open: resolve('[data-testid="shortcuts-hint-open"]'),
          close: resolve('[data-testid="shortcuts-hint-close"]'),
        }
      })
      expect(hitTargets.input).toBe(true)
      expect(hitTargets.open).toBe(true)
      expect(hitTargets.close).toBe(true)
    }
  })
})
