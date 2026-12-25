/**
 * 统一画布指令栏（issue #192）真机 E2E 冒烟与验收用例：
 * 1) 空画布显示居中破冰卡（command-bar-launcher），添加元素后切换为底部常驻（command-bar-docked），清空后恢复；
 *    全应用任意状态仅存在 1 个 Agent 文本输入框（textarea[data-agent-input] === 1）；
 * 2) 破冰卡粘贴文本提交在 Mock 模式下完成一轮建图；
 * 3) 点击「打开示例：含逻辑漏洞的订单状态流」写入订单状态流并切到底部形态；
 * 4) 框选 3 个元素生成 3 个选区 Chip，提交后上下文携带这 3 个元素引用；取消选择后自动 Chip 移除、手动 @ Chip 保留；
 * 5) 选区工具条不再有独立就地 AI 气泡，点击 AI 按钮聚焦统一指令栏；
 * 6) 窄视口 660×700 下把抽屉拖到最宽（520px）时，指令栏与快捷键提示切换覆盖态浮于抽屉之上，
 *    保持水平排版不溢出到左侧导航、互不重叠、且与 viewport-bar / 工具岛均不相交且可点。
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

    // 展开右侧「对话与审计」抽屉：抽屉接管输入，全应用仍只有 1 个 Agent textarea
    await ensureRightDrawerOpen(page)
    await expect(
      page.getByTestId('right-workbench').locator('textarea[data-agent-input]'),
    ).toHaveCount(1)
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)
    await page.getByTestId('drawer-close-btn').click()
    // 2. 添加 1 个元素 → 切换为底部常驻形态；删除后保持停靠，避免打断创作
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect(page.getByTestId('command-bar-launcher')).toHaveCount(0)
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    await page.keyboard.press('Delete')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(0)
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)

    // 3. 破冰卡粘贴框提交多行 PRD 文本在 Mock 模式下完成一轮建图
    await page.reload()
    const input = launcher.locator('textarea[data-agent-input]')
    await input.fill('1. 用户提交订单并校验库存\n2. 库存充足则扣款发货\n3. 库存不足则提示缺货')
    await input.press('Enter')

    // 连线层先于节点层渲染，空 <g> 占位不可见；断言真实可见的图形节点而非 first()（issue #192 / #195）
    await expect(
      page.locator('.canvas-frame svg g[data-layer="nodes"] g[data-element-id]').first(),
    ).toBeVisible()
    await expect(page.getByTestId('command-bar-collapsed')).toBeVisible()
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)
    await expect(
      page.getByTestId('right-workbench').getByTestId('exec-episode-summary').first(),
    ).toContainText('1 次工具调用 · 影响 6 个元素')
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

    // 校验停手 2.5s 后右下角静默体检胶囊检出全部 3 类逻辑瑕疵（孤立 · 重叠 · 空白），且顶栏已无旧体检入口
    await expect(page.getByTestId('health-check-btn')).toHaveCount(0)
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('孤立')
    await expect(capsule).toContainText('重叠')
    await expect(capsule).toContainText('空白')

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
    // 缩放条和工具条会随视口变化，选择真实可点击的画布空白区域。
    const background = page.locator('[data-role="canvas-background"]')
    const position = await background.evaluate((el) => {
      const box = el.getBoundingClientRect()
      for (let y = Math.max(0, box.top) + 16; y < Math.min(innerHeight, box.bottom); y += 32) {
        for (let x = Math.max(0, box.left) + 16; x < Math.min(innerWidth, box.right); x += 32) {
          if (document.elementFromPoint(x, y) === el) return { x: x - box.left, y: y - box.top }
        }
      }
      throw new Error('画布没有可点击的空白区域')
    })
    await background.click({ position })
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

    await input.fill('解释这几个节点的关系')
    await input.press('Enter')
    await ensureRightDrawerOpen(page)
    const drawer = page.getByTestId('right-workbench')
    // 选区 3 个元素 + 手动 @ 1 个元素均随提示词上下文送出，同时仅显式 @ 提及的 1 个元素写入 mentionedIds，避免选区误锁 MentionScope
    await expect(drawer).toContainText(
      '针对元素 矩形「已支付」、矩形「已发货」、矩形「已完成」、矩形「待支付」',
    )
    await expect(drawer).toContainText('针对提及的 1 个画布元素')
  })

  test('@F4.9 窄视口 660×700 拖宽抽屉到上限时，指令栏与快捷键提示不压成竖排、不溢出左侧导航且均可点', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 660, height: 700 })
    await openBlankCanvasWorkspace(page)

    const hint = page.getByTestId('shortcuts-hint-toast')
    await expect(hint).toBeVisible()

    const launcher = await page.getByTestId('command-bar-launcher').boundingBox()
    const tools = await page.locator('.floating-toolbar').boundingBox()
    expect(launcher!.x).toBeGreaterThanOrEqual(tools!.x + tools!.width + 12)

    // 新建 1 个元素使指令栏切到底部常驻态，再展开抽屉并经真实拖拽拉到最大宽度
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    const commandBarSlot = page.getByTestId('workbench-slot-command-bar')
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-inspector').click()

    const handle = page.locator('.right-resize-handle')
    const handleBox = await handle.boundingBox()
    expect(handleBox).not.toBeNull()
    const dragY = handleBox!.y + handleBox!.height / 2
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, dragY)
    await page.mouse.down()
    await page.mouse.move(handleBox!.x - 600, dragY, { steps: 8 })
    await page.mouse.up()

    await expect(page.getByTestId('workspace-body')).toHaveAttribute(
      'data-drawer-covers-stage',
      'true',
    )

    const [bodyBox, slotBox, hintBox, viewportBarBox, toolbarBox] = await Promise.all([
      page.getByTestId('workspace-body').boundingBox(),
      commandBarSlot.boundingBox(),
      hint.boundingBox(),
      page.locator('.zoom-pill.viewport-bar').boundingBox(),
      page.locator('.floating-toolbar').boundingBox(),
    ])
    expect(bodyBox).not.toBeNull()
    expect(slotBox).not.toBeNull()
    expect(hintBox).not.toBeNull()
    expect(viewportBarBox).not.toBeNull()
    expect(toolbarBox).not.toBeNull()

    const boxesOverlap = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

    // 指令栏保持可用宽度（>= 280px）且完整落在 workspace-body 内，不会溢出到左侧导航
    expect(slotBox!.width).toBeGreaterThanOrEqual(280)
    expect(slotBox!.height).toBeLessThan(slotBox!.width)
    expect(slotBox!.x).toBeGreaterThanOrEqual(bodyBox!.x - 1)
    expect(slotBox!.x + slotBox!.width).toBeLessThanOrEqual(bodyBox!.x + bodyBox!.width + 1)

    // 快捷键提示保持水平排版、完整落在工作区内，且不与 viewport-bar、工具岛、指令栏相交
    expect(hintBox!.width).toBeGreaterThan(hintBox!.height)
    expect(hintBox!.y).toBeGreaterThanOrEqual(bodyBox!.y)
    expect(hintBox!.y + hintBox!.height).toBeLessThanOrEqual(bodyBox!.y + bodyBox!.height)
    expect(await page.locator('.canvas-stage').evaluate((stage) => stage.scrollTop)).toBe(0)
    expect(hintBox!.x).toBeGreaterThanOrEqual(bodyBox!.x - 1)
    expect(hintBox!.x + hintBox!.width).toBeLessThanOrEqual(bodyBox!.x + bodyBox!.width + 1)
    expect(boxesOverlap(hintBox!, viewportBarBox!)).toBe(false)
    expect(boxesOverlap(hintBox!, toolbarBox!)).toBe(false)
    expect(boxesOverlap(hintBox!, slotBox!)).toBe(false)

    // 两者均真实可点击交互
    const input = commandBarSlot.locator('textarea[data-agent-input]')
    await input.click()
    await expect(input).toBeFocused()
    await page.getByTestId('shortcuts-hint-close').click()
    await expect(hint).toHaveCount(0)
  })
  test('@F4.9 首轮问答自动显示回复，收起后继续发送不再展开', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    const launcher = page.getByTestId('command-bar-launcher')
    const input = launcher.getByLabel('指令输入')
    await input.fill('你能搜索了吗')
    await input.press('Enter')
    const drawer = page.getByTestId('right-workbench')
    await expect(launcher).toHaveCount(0)
    await expect(page.getByTestId('canvas-title')).toHaveText('你能搜索了吗')
    await expect(page.getByTestId('command-bar-collapsed')).toBeVisible()
    await expect(page.locator('textarea[data-agent-input]')).toHaveCount(1)
    await expect(drawer.locator('textarea[data-agent-input]')).toBeVisible()
    await expect(drawer.getByText('没有找到与「你能搜索了吗」匹配的元素。')).toBeVisible()

    await page.getByTestId('drawer-close-btn').click()
    const docked = page.getByTestId('command-bar-docked').getByLabel('指令输入')
    await docked.fill('生成示例流程图')
    await docked.press('Enter')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await expect(drawer).toBeHidden()
    await expect(docked).toBeVisible()
  })
})
