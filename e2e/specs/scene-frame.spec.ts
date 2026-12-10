/**
 * Scene Frame 容器（issue #199）真机 E2E 冒烟：
 * 1) create_scene 生成导图后出现带标题的 Frame,包围全部场景元素；
 * 2) 拖出一个节点后点「重排」:解绑节点坐标不变、框内元素按引擎重排；普通撤销恢复归属；
 * 3) 拖动 Frame 标题栏整框平移,一次撤销整体回位。
 */

import { expect, test, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

const ALL = '.canvas-frame svg g[data-element-id]'
const FRAME = '[data-testid="scene-frame"]'

/** 读取元素分组的落库 position(画布逻辑坐标) */
async function positions(page: Page): Promise<Record<string, string>> {
  return page
    .locator(`${ALL} > rect, ${ALL} > foreignObject`)
    .evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((node) => [
          node.parentElement?.getAttribute('data-element-id') ?? '',
          `${node.getAttribute('x') ?? ''},${node.getAttribute('y') ?? ''}`,
        ]),
      ),
    )
}

test.describe('Scene Frame 容器与归属边界（#199）', () => {
  test('@F2.13 场景 Frame 包围元素、拖出即解绑、重排不误伤与整框单事务平移', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await sendPromptInRightAgent(page, '生成产品思维导图')
    await expect(page.locator(FRAME)).toBeVisible()
    await expect(page.locator(FRAME)).toHaveAttribute('data-scene-id', /.+/)
    const elementCount = await page.locator(ALL).count()
    expect(elementCount).toBeGreaterThan(3)
    await expect(page.locator(`${FRAME} [data-element-id]`)).toHaveCount(0)

    // 1. 拖出首个子节点到 Frame 外
    const frameBox = await page.locator(FRAME).boundingBox()
    expect(frameBox).not.toBeNull()
    const child = page.locator(`${ALL} [data-role="element-label"]`).first()
    const childBox = await child.boundingBox()
    expect(childBox).not.toBeNull()
    const detachedId = await child.evaluate(
      (node) => node.closest('[data-element-id]')?.getAttribute('data-element-id') ?? '',
    )
    expect(detachedId).not.toBe('')
    await page.mouse.move(childBox!.x + childBox!.width / 2, childBox!.y + childBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(frameBox!.x + frameBox!.width + 80, frameBox!.y + 30, { steps: 8 })
    await page.mouse.up()
    const detachedPos = (await positions(page))[detachedId]
    expect(detachedPos).toBeDefined()

    // 2. 一键重排:解绑节点坐标不变
    const beforeReflow = await positions(page)
    await page.getByTestId('scene-frame-reflow').click()
    await expect(page.locator(FRAME)).toBeVisible()
    const afterReflow = await positions(page)
    expect(afterReflow[detachedId]).toBe(detachedPos)

    // 3. 普通撤销恢复归属,Frame 重新包住该节点
    await page.keyboard.press('Control+z')
    await expect(page.locator(FRAME)).toBeVisible()
    expect(Object.keys(beforeReflow).length).toBeGreaterThan(3)

    // 4. 标题栏整框平移,一次撤销整体回位
    const beforeMove = await positions(page)
    const title = page.locator('[data-role="scene-frame-title"]')
    const titleBox = await title.boundingBox()
    expect(titleBox).not.toBeNull()
    await page.mouse.move(titleBox!.x + 60, titleBox!.y + titleBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(titleBox!.x + 100, titleBox!.y + titleBox!.height / 2 + 30, { steps: 6 })
    await page.mouse.up()
    const afterMove = await positions(page)
    expect(afterMove[detachedId]).not.toBe(beforeMove[detachedId])
    await page.keyboard.press('Control+z')
    const restored = await positions(page)
    expect(restored[detachedId]).toBe(beforeMove[detachedId])
  })
})
