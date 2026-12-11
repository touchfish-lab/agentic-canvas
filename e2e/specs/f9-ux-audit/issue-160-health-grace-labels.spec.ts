import { expect, test, type Locator, type Page } from '@playwright/test'
import { collectVisibleTextFontSizes, expectTextContrastAtLeast } from '../../helpers/a11y'
import {
  enableAttributionLens,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

/** 手工新建的元素 ID 以 el-id- 开头，Agent 创建的元素不带这个前缀 */
const MANUAL_ELEMENTS = '.canvas-frame svg g[data-element-id^="el-id-"]'
const ALL_ELEMENTS = '.canvas-frame svg g[data-element-id]'

/**
 * 拖动某个画布元素，并校验它在屏幕上确实移动了。
 * 元素不能被拖出画板，而新建元素落在视口中心并逐个向下级联（#145），向下 / 向右的空间常常不足：
 * 位移按画板内的剩余空间收缩；该方向几乎没有空间时改为反向拖动。目的是完成一次真实的移动，
 * 方向与距离本身不影响被测的体检宽限逻辑。
 */
async function dragBy(page: Page, target: Locator, dx: number, dy: number): Promise<void> {
  const before = await target.boundingBox()
  const frame = await page.locator('.canvas-frame').boundingBox()
  expect(before).not.toBeNull()
  expect(frame).not.toBeNull()
  // 元素边缘到画板边缘的可用空间：向右 / 向下为正方向，向左 / 向上为反方向
  const aheadOrBehind = (delta: number, ahead: number, behind: number) => {
    const room = delta >= 0 ? ahead : behind
    const opposite = delta >= 0 ? -behind : ahead
    return room - 24 >= 40
      ? { step: delta, room: room - 24 }
      : { step: opposite, room: Math.abs(opposite) - 24 }
  }
  const fit = (step: number, room: number) => Math.sign(step) * Math.min(Math.abs(step), room)
  const axisX = aheadOrBehind(
    dx,
    frame!.x + frame!.width - (before!.x + before!.width),
    before!.x - frame!.x,
  )
  const axisY = aheadOrBehind(
    dy,
    frame!.y + frame!.height - (before!.y + before!.height),
    before!.y - frame!.y,
  )
  const stepX = fit(axisX.step, axisX.room)
  const stepY = fit(axisY.step, axisY.room)
  await page.mouse.move(before!.x + before!.width / 2, before!.y + before!.height / 2)
  await page.mouse.down()
  await page.mouse.move(
    before!.x + before!.width / 2 + stepX,
    before!.y + before!.height / 2 + stepY,
    {
      steps: 8,
    },
  )
  await page.mouse.up()
  const after = await target.boundingBox()
  expect(after).not.toBeNull()
  // 实际位移与计划同向，且不小于计划位移的一半
  expect((after!.x - before!.x) * Math.sign(stepX)).toBeGreaterThan(Math.abs(stepX) / 2)
  expect((after!.y - before!.y) * Math.sign(stepY)).toBeGreaterThan(Math.abs(stepY) / 2)
}

/** 双击元素进入行内编辑并提交文字 */
async function typeInto(page: Page, target: Locator, text: string): Promise<void> {
  await target.dblclick()
  const editor = page.getByTestId('inline-text-editor')
  await expect(editor).toBeVisible()
  await editor.fill(text)
  await editor.press('Enter')
}

/** 打开顶栏体检弹层（已打开时不重复点击，避免把弹层切换成收起），并等入场动画结束 */
async function openHealthPopover(page: Page): Promise<Locator> {
  const popover = page.getByTestId('health-popover')
  if (!(await popover.isVisible())) await page.getByTestId('health-check-btn').click()
  await expect(popover).toBeVisible()
  // 入场动画期间弹层透明，度量字号与对比度要等到动画结束
  await popover.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map((animation) => animation.finished))
  })
  return popover
}

async function elementIds(page: Page): Promise<string[]> {
  return page
    .locator(ALL_ELEMENTS)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-element-id') ?? ''))
}

test.describe('F9 体验巡查修复回归 · issue #160 体检创作宽限与可定位建议', () => {
  test('@F9.18 刚新建的空白图形不扣分，定稿后按原规则判定，建议可定位且不含元素 ID', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await enableAttributionLens(page)
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(6)
    await expect(page.locator(MANUAL_ELEMENTS)).toHaveCount(0)

    const healthBtn = page.getByTestId('health-check-btn')
    const badge = healthBtn.locator('.health-badge')
    await expect(badge).toHaveCount(0)

    // 1. 从工具条新建一个矩形（尚未输入文字）：角标数与分数都不因它变化
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(7)
    const freshRect = page.locator(`${MANUAL_ELEMENTS}[data-type="shape"]`)
    await expect(freshRect).toHaveCount(1)
    await expect(freshRect).toHaveAttribute('data-attribution', 'user')
    await expect(badge).toHaveCount(0)
    let popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 100 分')
    await expect(popover).toContainText('0 项建议')
    await expect(popover.locator('.health-issue-item')).toHaveCount(0)

    // 2. 再新建一个文本框：仍然不扣分，体检保持满分
    await page.getByTestId('toolbar-create-text').click()
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(8)
    const freshText = page.locator(`${MANUAL_ELEMENTS}[data-type="text"]`)
    await expect(freshText).toHaveCount(1)
    await expect(freshText).toContainText('文本')
    await expect(badge).toHaveCount(0)
    popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 100 分')
    await expect(popover).toContainText('0 项建议')
    await healthBtn.click()
    await expect(popover).toHaveCount(0)

    // 3. 用户转向别处（拖动文本框）：空白矩形已失焦，这次修改让它定稿，被孤立与空白两条规则检出
    await freshText.click()
    await dragBy(page, freshText, 320, 260)
    await expect(badge).toHaveText('2')
    popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 74 分')
    await expect(popover).toContainText('2 项建议')

    // 建议用「方位 + 类型」指代问题矩形，全文不出现元素 ID
    // （新建元素落在视口中心，方位随落点而定，这里只断言「…的矩形」这一命名形式）
    const emptyCard = popover.locator('[data-issue-kind="empty-shape"]')
    const isolatedCard = popover.locator('[data-issue-kind="isolated-node"]')
    await expect(emptyCard).toContainText('1 个图形尚未填写标题说明')
    await expect(emptyCard).toContainText(/的矩形/)
    await expect(isolatedCard).toContainText('发现 1 个孤立图形节点')
    await expect(isolatedCard).toContainText(/的矩形/)
    expect(await popover.innerText()).not.toContain('el-id-')

    // 「定位高亮」被突出显示：加粗、不小于 12px、带描边、文字对比度不低于 4.5
    const locateBtn = isolatedCard.getByTestId('health-issue-locate-btn')
    await expect(locateBtn).toHaveText('定位高亮')
    const locateStyle = await locateBtn.evaluate((node) => {
      const style = getComputedStyle(node)
      return {
        fontWeight: Number(style.fontWeight),
        fontSize: Number.parseFloat(style.fontSize),
        borderWidth: Number.parseFloat(style.borderTopWidth),
      }
    })
    expect(locateStyle.fontWeight).toBeGreaterThanOrEqual(600)
    expect(locateStyle.fontSize).toBeGreaterThanOrEqual(12)
    expect(locateStyle.borderWidth).toBeGreaterThan(0)
    const contrast = await expectTextContrastAtLeast(locateBtn, 4.5, {
      label: '体检卡片「定位高亮」按钮',
    })
    expect(contrast.ratio).toBeGreaterThan(4.5)
    const fontSizeSamples = await collectVisibleTextFontSizes(
      page,
      '[data-testid="health-popover"]',
    )
    // 两张体检卡片上的「定位高亮」都是可见文字，且字号不小于 12px
    const locateSamples = fontSizeSamples.filter((sample) => sample.text === '定位高亮')
    expect(locateSamples).toHaveLength(2)
    for (const sample of locateSamples) {
      expect(sample.fontSize).toBeGreaterThanOrEqual(12)
    }

    // 点击「定位高亮」后，问题矩形在画布上被选中并高亮
    await locateBtn.click()
    await expect(freshRect).toHaveAttribute('data-highlighted', 'true')
    await expect(freshRect).toHaveAttribute('data-focused', 'true')

    // 4. 给矩形输入文字：不再算空白，但尚未连线，仍被孤立规则检出
    await typeInto(page, freshRect, '人工补充')
    await expect(freshRect).toContainText('人工补充')
    await expect(badge).toHaveText('1')
    popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 82 分')
    await expect(popover).toContainText('矩形「人工补充」 尚未与其余节点建立连线')
    await expect(popover.locator('[data-issue-kind="empty-shape"]')).toHaveCount(0)
    expect(await popover.innerText()).not.toContain('el-id-')

    // 5. 交由 AI 修复：发给右侧的提示词不含元素 ID；修复后 0 个问题、100 分、角标消失
    await popover.getByTestId('health-issue-fix-btn').click()
    await expect(popover).toHaveCount(0)
    await expect(page.getByTestId('right-workbench')).toContainText('已完成体检并执行自动修复')
    const bubbleText = await page
      .getByTestId('right-workbench')
      .locator('.user-bubble')
      .last()
      .innerText()
    expect(bubbleText).toContain('connect_elements')
    expect(bubbleText).toContain('矩形「人工补充」')
    expect(bubbleText).not.toContain('el-id-')
    await expect(badge).toHaveCount(0)
    popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 100 分')
    await expect(popover).toContainText('0 项建议')
    // 修复补上的连线也真实落在画布上：元素总数比修复前更多
    expect(await page.locator(ALL_ELEMENTS).count()).toBeGreaterThan(8)
  })

  test('@F9.18 连续落笔记为同一段创作：连续新建多个空白图形期间不扣分，转向修改后才按原规则判定', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const badge = page.getByTestId('health-check-btn').locator('.health-badge')

    // 连续新建 4 个空白矩形，每落一笔都不出现角标
    let lastCreatedId = ''
    for (let index = 1; index <= 4; index += 1) {
      const idsBefore = await elementIds(page)
      await page.getByTestId('toolbar-create-rectangle').click()
      await expect(page.locator(ALL_ELEMENTS)).toHaveCount(index)
      lastCreatedId = (await elementIds(page)).find((id) => !idsBefore.includes(id)) ?? ''
      await expect(badge).toHaveCount(0)
    }
    expect(lastCreatedId).toContain('el-id-')
    let popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 100 分')
    await expect(popover).toContainText('0 项建议')

    // 拖动最后一个矩形（在它自己身上的操作）：此前新建的三个空白矩形定稿，按原规则检出
    const lastRect = page.locator(`${ALL_ELEMENTS}[data-element-id="${lastCreatedId}"]`)
    await lastRect.click()
    await dragBy(page, lastRect, 360, 300)
    await expect(badge).toHaveText('2')
    popover = await openHealthPopover(page)
    await expect(popover).toContainText('画布健康体检 · 74 分')
    const emptyCard = popover.locator('[data-issue-kind="empty-shape"]')
    await expect(emptyCard).toContainText('3 个图形尚未填写标题说明')
    await expect(popover.locator('[data-issue-kind="isolated-node"]')).toContainText(
      '发现 3 个孤立图形节点',
    )
    // 被拖动的那个矩形仍在创作宽限中：问题列表只点名 3 个，且用类型指代、不含元素 ID
    const emptyCardText = await emptyCard.innerText()
    expect(emptyCardText).not.toContain('el-id-')
    expect(emptyCardText).toContain('矩形')
  })
})
