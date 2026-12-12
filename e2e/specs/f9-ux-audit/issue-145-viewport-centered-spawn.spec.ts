/**
 * F9.3 · issue #145 回归：工具条新建的元素跟随当前视口落点。
 *
 * - 默认适应比例 / 25% / 250% 缩放下平移画布后，7 种新建元素都落在可视区域中心（±10%）且完整可见
 * - 画布大部分移出视野时新建，视图自动移到新元素
 * - 连续 3 次新建互不重叠；有选中元素时贴其下方 / 贴底边改放右侧，不遮挡选中元素
 * - 新建后处于选中态，Delete 可删除、Ctrl+Z 可撤销；双击创建与工具条行为一致
 */

import { expect, test, type Page } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../../src/shared/element'
import { openBlankCanvasWorkspace, openSeededCanvasWorkspace } from '../../helpers/workbench'

const ELEMENT_TOOL_IDS = [
  'toolbar-create-text',
  'toolbar-create-rectangle',
  'toolbar-create-circle',
  'toolbar-create-diamond',
  'toolbar-create-triangle',
  'toolbar-create-hexagon',
  'toolbar-create-star',
] as const

interface Box {
  x: number
  y: number
  width: number
  height: number
}

function centerOf(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

function sameBox(left: Box | null, right: Box | null): boolean {
  if (left === null || right === null) return left === right
  return (
    Math.abs(left.x - right.x) < 0.5 &&
    Math.abs(left.y - right.y) < 0.5 &&
    Math.abs(left.width - right.width) < 0.5 &&
    Math.abs(left.height - right.height) < 0.5
  )
}

async function readBox(page: Page, selector: string): Promise<Box | null> {
  return page.locator(selector).first().boundingBox()
}

/** 等待画板的平移 / 缩放过渡与进场动画完全停止：包围盒连续 0.4 秒不变 */
async function waitForCanvasSettled(page: Page): Promise<void> {
  let previous: Box | null = null
  let stableCount = 0
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await readBox(page, '.canvas-frame')
    if (sameBox(current, previous)) {
      stableCount += 1
      if (stableCount >= 8) return
    } else {
      stableCount = 0
    }
    previous = current
    await page.waitForTimeout(50)
  }
  throw new Error('画板包围盒在 6 秒内未稳定')
}

/** 选中框的包围盒：即新建元素在画板坐标下的包围盒，不受图形形状（如星形）留白影响 */
async function readSelectedElementBox(page: Page): Promise<Box> {
  const box = await readBox(page, '[data-role="selection-overlay"] > rect')
  expect(box).not.toBeNull()
  return box!
}

function expectFullyInside(inner: Box, outer: Box, tolerance = 1): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - tolerance)
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - tolerance)
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + tolerance)
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + tolerance)
}

function expectCenteredWithin(inner: Box, outer: Box, maxRatio: number): void {
  const innerCenter = centerOf(inner)
  const outerCenter = centerOf(outer)
  expect(Math.abs(innerCenter.x - outerCenter.x)).toBeLessThanOrEqual(outer.width * maxRatio)
  expect(Math.abs(innerCenter.y - outerCenter.y)).toBeLessThanOrEqual(outer.height * maxRatio)
}

function expectDisjoint(left: Box, right: Box): void {
  const separated =
    left.x + left.width <= right.x + 0.5 ||
    right.x + right.width <= left.x + 0.5 ||
    left.y + left.height <= right.y + 0.5 ||
    right.y + right.height <= left.y + 0.5
  expect(separated).toBe(true)
}

/** 用滚轮平移画布：delta 正值对应画布向负方向移动（避开空白画布居中破冰卡区域） */
async function panCanvasWithWheel(page: Page, deltaX: number, deltaY: number): Promise<void> {
  const stage = await readBox(page, '.canvas-stage')
  expect(stage).not.toBeNull()
  await page.mouse.move(stage!.x + 120, stage!.y + 120)
  await page.mouse.wheel(deltaX, deltaY)
  await waitForCanvasSettled(page)
}

/** 从 100% 读数出发，用视口控制条把缩放调到指定百分比 */
async function setZoomPercent(page: Page, percent: number): Promise<void> {
  const readout = page.getByTestId('zoom-reset-btn')
  await readout.click()
  await expect(readout).toHaveText('100%')
  const stepTestId = percent > 100 ? 'zoom-in-btn' : 'zoom-out-btn'
  for (let click = 0; click < 20; click += 1) {
    if ((await readout.textContent()) === `${percent}%`) break
    await page.getByTestId(stepTestId).click()
  }
  await expect(readout).toHaveText(`${percent}%`)
  await waitForCanvasSettled(page)
}

function elementLocator(page: Page) {
  return page.locator('.canvas-frame svg g[data-element-id]')
}

/**
 * 在当前视图下逐一创建 7 种元素：每个新元素都必须完整落在画布舞台内、
 * 位于可视区域中心 ±10%，校验后撤销再创建下一种。
 */
async function expectEveryToolbarElementCentered(page: Page): Promise<void> {
  const stage = await readBox(page, '.canvas-stage')
  expect(stage).not.toBeNull()
  for (const toolId of ELEMENT_TOOL_IDS) {
    await page.getByTestId(toolId).dblclick()
    await expect(elementLocator(page)).toHaveCount(1)
    await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)
    await waitForCanvasSettled(page)

    const box = await readSelectedElementBox(page)
    expectFullyInside(box, stage!)
    expectCenteredWithin(box, stage!, 0.1)

    await page.keyboard.press('Control+z')
    await expect(elementLocator(page)).toHaveCount(0)
  }
}

test.describe('F9.3 新建元素落点跟随当前视口（issue #145）', () => {
  test('@F9.3 默认适应比例下滚轮平移后，7 种工具条新建元素都落在可视区域中心', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    // 复现巡查场景：滚轮把画布向左上平移约 200px，画板左上角移出视野
    await panCanvasWithWheel(page, 400, 240)
    const stage = await readBox(page, '.canvas-stage')
    expect(stage).not.toBeNull()
    const frameBefore = await readBox(page, '.canvas-frame')
    expect(frameBefore).not.toBeNull()
    expect(frameBefore!.x).toBeLessThan(stage!.x)
    expect(frameBefore!.y).toBeLessThan(stage!.y)

    for (const toolId of ELEMENT_TOOL_IDS) {
      await page.getByTestId(toolId).dblclick()
      await expect(elementLocator(page)).toHaveCount(1)
      await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)

      const box = await readSelectedElementBox(page)
      // 平移后仍完整落在 .canvas-stage 内，且位于中心区域（±10%）
      expectFullyInside(box, stage!)
      expectCenteredWithin(box, stage!, 0.1)
      // 视口中心仍在画板内：视图不发生移动
      expect(sameBox(await readBox(page, '.canvas-frame'), frameBefore)).toBe(true)

      await page.keyboard.press('Control+z')
      await expect(elementLocator(page)).toHaveCount(0)
    }
  })

  test('@F9.3 25% 缩放下平移后新建元素居中可见', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    await setZoomPercent(page, 25)
    await panCanvasWithWheel(page, -400, -320)
    await expectEveryToolbarElementCentered(page)
  })

  test('@F9.3 250% 缩放下大幅平移后新建元素居中可见', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    await setZoomPercent(page, 250)
    await panCanvasWithWheel(page, -1600, -1200)
    await expectEveryToolbarElementCentered(page)
  })

  test('@F9.3 抓手拖拽把画布平移到大部分移出视野后新建，视图自动移到新元素', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    const stage = await readBox(page, '.canvas-stage')
    expect(stage).not.toBeNull()
    // 从舞台右下角附近起手，按住中键拖拽（抓手平移）：画布向左上移走约 500px，只剩右下角一小块留在视野内
    const start = { x: stage!.x + stage!.width - 150, y: stage!.y + stage!.height - 150 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(start.x - 560, start.y - 480, { steps: 12 })
    await page.mouse.up({ button: 'middle' })
    await waitForCanvasSettled(page)

    const frameBefore = await readBox(page, '.canvas-frame')
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(elementLocator(page)).toHaveCount(1)
    await waitForCanvasSettled(page)

    const box = await readSelectedElementBox(page)
    expectFullyInside(box, stage!)
    expectCenteredWithin(box, stage!, 0.1)
    // 视口中心落在画板之外：视图随新建自动平移，把新元素带到可视区域中心
    expect(sameBox(await readBox(page, '.canvas-frame'), frameBefore)).toBe(false)
  })

  test('@F9.3 连续 3 次新建互不重叠且都完整落在画布舞台内', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    const stage = await readBox(page, '.canvas-stage')
    expect(stage).not.toBeNull()
    const boxes: Box[] = []
    for (const toolId of [
      'toolbar-create-rectangle',
      'toolbar-create-text',
      'toolbar-create-circle',
    ]) {
      await page.getByTestId(toolId).dblclick()
      await expect(elementLocator(page)).toHaveCount(boxes.length + 1)
      await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)
      const box = await readSelectedElementBox(page)
      expectFullyInside(box, stage!)
      boxes.push(box)
    }

    expectDisjoint(boxes[0]!, boxes[1]!)
    expectDisjoint(boxes[0]!, boxes[2]!)
    expectDisjoint(boxes[1]!, boxes[2]!)
  })

  test('@F9.3 选中元素后新建落在其下方且不遮挡，Delete 只删除新元素', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(elementLocator(page)).toHaveCount(1)
    const rectangle = (await elementLocator(page).first().locator('rect').first().boundingBox())!
    const rectangleGroup = elementLocator(page).first()
    const rectangleId = await rectangleGroup.getAttribute('data-element-id')

    await page.getByTestId('toolbar-create-text').dblclick()
    await expect(elementLocator(page)).toHaveCount(2)
    const text = await readSelectedElementBox(page)

    // 新文本在矩形正下方：顶部不低于矩形底边，左边缘对齐，两包围盒不相交
    expect(text.y).toBeGreaterThanOrEqual(rectangle.y + rectangle.height)
    expect(Math.abs(text.x - rectangle.x)).toBeLessThanOrEqual(1)
    expectDisjoint(text, rectangle)
    const rectangleAfter = await page
      .locator(`.canvas-frame svg g[data-element-id="${rectangleId}"] rect`)
      .first()
      .boundingBox()
    expect(sameBox(rectangleAfter, rectangle)).toBe(true)

    await page.keyboard.press('Delete')
    await expect(elementLocator(page)).toHaveCount(1)
    await expect(page.locator(`.canvas-frame svg g[data-element-id="${rectangleId}"]`)).toHaveCount(
      1,
    )
  })

  test('@F9.3 选中元素贴近画板底边时，新元素改放右侧且不遮挡', async ({ page }) => {
    const doc = {
      ...createEmptyCanvasDocument(),
      elements: {
        'seed-bottom': {
          id: 'seed-bottom',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 420, y: 720 },
          size: { width: 140, height: 80 },
          text: '贴底矩形',
          style: { fill: '#e8f2ef', stroke: '#475569' },
        },
      },
    }
    await openSeededCanvasWorkspace(page, { document: doc })
    await waitForCanvasSettled(page)

    const seed = page.locator('.canvas-frame svg g[data-element-id="seed-bottom"]')
    await seed.click()
    await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)

    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(elementLocator(page)).toHaveCount(2)
    await waitForCanvasSettled(page)
    const created = await readSelectedElementBox(page)
    const seedBoxAfter = await seed.boundingBox()
    expect(seedBoxAfter).not.toBeNull()

    // 下方已到画板边缘：新矩形改放右侧，左边缘不小于选中矩形右边缘，且互不相交
    expect(created.x).toBeGreaterThanOrEqual(seedBoxAfter!.x + seedBoxAfter!.width - 1)
    expect(created.y).toBeCloseTo(seedBoxAfter!.y, 0)
    expectDisjoint(created, seedBoxAfter!)

    await page.keyboard.press('Delete')
    await expect(elementLocator(page)).toHaveCount(1)
    await expect(seed).toHaveCount(1)
  })

  test('@F9.3 新建后处于选中态，按 Delete 删除、按 Ctrl+Z 撤销', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    await page.getByTestId('toolbar-create-hexagon').dblclick()
    await expect(elementLocator(page)).toHaveCount(1)
    // 选中态：出现选中框、四角控制点与选中工具条
    await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)
    await expect(page.locator('[data-role="resize-handle"]')).toHaveCount(4)
    await expect(page.getByTestId('selection-toolbar')).toBeVisible()

    await page.keyboard.press('Delete')
    await expect(elementLocator(page)).toHaveCount(0)
    await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(0)

    await page.keyboard.press('Control+z')
    await expect(elementLocator(page)).toHaveCount(1)

    await page.keyboard.press('Control+z')
    await expect(elementLocator(page)).toHaveCount(0)
  })

  test('@F9.3 双击创建与工具条一致：原位置创建并选中、可删除可撤销，视图不动', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await waitForCanvasSettled(page)

    const svg = page.locator('.canvas-frame svg').first()
    const frameBefore = await readBox(page, '.canvas-frame')
    // 画板左侧空白处：避开左上角视口工具条与中央模板卡片
    await svg.dblclick({ position: { x: 60, y: 300 } })
    const editor = page.getByTestId('inline-text-editor')
    await expect(editor).toBeVisible()
    await editor.fill('双击新建卡片')
    await editor.press('Enter')

    await expect(elementLocator(page)).toHaveCount(1)
    await expect(page.locator('[data-role="selection-overlay"]')).toHaveCount(1)
    const svgBox = await svg.boundingBox()
    expect(svgBox).not.toBeNull()
    const created = await readSelectedElementBox(page)
    // 文本元素的左上角就是双击位置（画板缩放换算取整到整像素，允许 2px 误差），并完整落在画板内
    expect(Math.abs(created.x - (svgBox!.x + 60))).toBeLessThanOrEqual(2)
    expect(Math.abs(created.y - (svgBox!.y + 300))).toBeLessThanOrEqual(2)
    expectFullyInside(created, frameBefore!)
    expect(sameBox(await readBox(page, '.canvas-frame'), frameBefore)).toBe(true)

    await page.keyboard.press('Delete')
    await expect(elementLocator(page)).toHaveCount(0)
    await page.keyboard.press('Control+z')
    await expect(elementLocator(page)).toHaveCount(1)
    await expect(page.locator('.canvas-frame svg')).toContainText('双击新建卡片')

    // 贴近画板右下边缘双击：文本框被夹取到画板内，右下角与画板边缘对齐，不会越界被裁掉
    await page.keyboard.press('Control+z')
    await expect(elementLocator(page)).toHaveCount(0)
    const svgSize = await svg.boundingBox()
    expect(svgSize).not.toBeNull()
    await svg.dblclick({
      position: { x: svgSize!.width - 12, y: svgSize!.height - 8 },
    })
    await expect(editor).toBeVisible()
    await editor.fill('贴边文本')
    await editor.press('Enter')
    await expect(elementLocator(page)).toHaveCount(1)
    const clamped = await readSelectedElementBox(page)
    const svgBoxAfter = await svg.boundingBox()
    expectFullyInside(clamped, svgBoxAfter!)
    expect(
      Math.abs(clamped.x + clamped.width - (svgBoxAfter!.x + svgBoxAfter!.width)),
    ).toBeLessThanOrEqual(1.5)
    expect(
      Math.abs(clamped.y + clamped.height - (svgBoxAfter!.y + svgBoxAfter!.height)),
    ).toBeLessThanOrEqual(1.5)
    await expect(page.locator('.canvas-frame svg')).toContainText('贴边文本')
  })
})
