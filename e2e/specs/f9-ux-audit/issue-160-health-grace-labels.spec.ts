/**
 * F9.18 · 体检胶囊保留创作宽限，已有内容时空白图形静置 3 秒自动定稿。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  enableAttributionLens,
  openBlankCanvasWorkspace,
  sendPromptInRightAgent,
} from '../../helpers/workbench'

const ALL_ELEMENTS = '.canvas-frame svg g[data-element-id]'
const MANUAL_ELEMENTS = '.canvas-frame svg g[data-element-id^="el-id-"]'

async function dragBy(page: Page, target: Locator, dx: number, dy: number): Promise<void> {
  const box = (await target.boundingBox())!
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + dx, cy + dy, { steps: 6 })
  await page.mouse.up()
}

async function elementIds(page: Page): Promise<string[]> {
  return page
    .locator(ALL_ELEMENTS)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-element-id') ?? ''))
}

test.describe('F9 体验巡查修复回归 · issue #160 体检创作宽限与静默胶囊联动（#196）', () => {
  test('@F9.18 刚新建的空白图形不扣分，定稿停手 2.5s 后触发胶囊并支持悬停高亮与 AI 修复', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)

    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(6)
    await expect(page.locator(MANUAL_ELEMENTS)).toHaveCount(0)

    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toHaveCount(0)

    // 1. 从工具条新建一个矩形和一个文本框（未输入文字）：处于创作宽限中，停手 > 2.5s 也不弹出胶囊
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await enableAttributionLens(page)
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(7)
    const freshRect = page.locator(`${MANUAL_ELEMENTS}[data-type="shape"]`)
    await expect(freshRect).toHaveAttribute('data-attribution', 'user')

    await page.getByTestId('toolbar-create-text').dblclick()
    await expect(page.locator(ALL_ELEMENTS)).toHaveCount(8)
    const freshText = page.locator(`${MANUAL_ELEMENTS}[data-type="text"]`)

    await page.waitForTimeout(2700)
    await expect(capsule).toHaveCount(0)

    // 2. 用户拖动文本框，空白矩形失焦定稿，停手 2.5s 后右下角检出 2 处问题（孤立 + 空白）
    await freshText.click()
    await dragBy(page, freshText, 320, 260)
    await page.getByTestId('zoom-fit-btn').click()
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('检出 2 处问题')
    await expect(capsule).toContainText('孤立 1')
    await expect(capsule).toContainText('空白 1')

    // 悬停胶囊高亮空白问题矩形
    await capsule.hover()
    await expect(freshRect).toHaveAttribute('data-highlighted', 'true')

    // 3. 给矩形输入文字：不再算空白，但仍孤立，停手后检出 1 处问题
    const beforeEdit = await elementIds(page)
    const frame = page.locator('.canvas-frame')
    const transform = () => frame.evaluate((node) => getComputedStyle(node).transform)
    await expect(frame).not.toContainClass('is-smooth-zoom')
    const baseline = await transform()
    const box = (await freshRect.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.click(x, y)
    await expect(capsule).toHaveCount(0)
    // 旧实现会在松手 500ms 后移动目标。第二击沿用首击的屏幕坐标。
    await page.waitForTimeout(650)
    expect(await transform()).toBe(baseline)
    await page.mouse.click(x, y, { clickCount: 2 })
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toBeFocused()
    await expect(editor).toHaveValue('')
    await page.waitForTimeout(650)
    expect(await transform()).toBe(baseline)
    const editorBox = (await editor.boundingBox())!
    expect(Math.abs(editorBox.x + editorBox.width / 2 - x)).toBeLessThanOrEqual(3)
    expect(Math.abs(editorBox.y + editorBox.height / 2 - y)).toBeLessThanOrEqual(3)
    await editor.fill('人工补充')
    await page.setViewportSize({ width: 1220, height: 760 })
    await expect(editor).toBeFocused()
    expect(await transform()).toBe(baseline)
    await editor.press('Enter')
    await expect.poll(transform).not.toBe(baseline)
    await expect(freshRect).toContainText('人工补充')
    // 首击会隐藏胶囊，第二击仍应编辑原矩形，不能在原坐标新建文本。
    expect((await elementIds(page)).sort()).toEqual(beforeEdit.sort())
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('检出 1 处问题')
    await expect(capsule).toContainText('孤立 1')
    expect(await capsule.innerText()).not.toContain('空白')

    // 4. 点击「交给 AI 修复」：仅引用问题元素发出提示且不含 el-id-，修复后胶囊隐身
    await page.getByTestId('health-capsule-fix').click()
    await expect(page.getByTestId('change-receipt')).toBeVisible({ timeout: 8_000 })
    const bubbleText = await page
      .getByTestId('right-workbench')
      .locator('.user-bubble')
      .last()
      .innerText()
    expect(bubbleText).toContain('矩形「人工补充」')
    expect(bubbleText).not.toContain('el-id-')
    await expect(capsule).toHaveCount(0)
    expect(await page.locator(ALL_ELEMENTS).count()).toBeGreaterThan(8)
  })

  test('@F9.18 连续落笔记为同一段创作：连续新建多个空白图形期间不触发胶囊，转向修改后按原规则判定', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const capsule = page.getByTestId('health-capsule')

    let lastCreatedId = ''
    for (let index = 1; index <= 4; index += 1) {
      const idsBefore = await elementIds(page)
      await page.getByTestId('toolbar-create-rectangle').dblclick()
      await expect(page.locator(ALL_ELEMENTS)).toHaveCount(index)
      lastCreatedId = (await elementIds(page)).find((id) => !idsBefore.includes(id)) ?? ''
      await expect(capsule).toHaveCount(0)
    }
    expect(lastCreatedId).toContain('el-id-')
    await page.waitForTimeout(2700)
    await expect(capsule).toHaveCount(0)

    // 拖动最后一个矩形使前三个定稿；静置满 3 秒后最后一个也纳入空白计数。
    const lastRect = page.locator(`${ALL_ELEMENTS}[data-element-id="${lastCreatedId}"]`)
    await lastRect.click()
    await dragBy(page, lastRect, 360, 300)
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('检出 5 处问题')
    await expect(capsule).toContainText('孤立 1')
    await expect(capsule).toContainText('空白 4')
    const sigIds = ((await capsule.getAttribute('data-signature')) ?? '').split(',').filter(Boolean)
    expect(sigIds).toHaveLength(4)
    expect(sigIds).toContain(lastCreatedId)
  })
})
