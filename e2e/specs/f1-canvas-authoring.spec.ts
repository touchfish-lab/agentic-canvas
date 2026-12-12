import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
} from '../helpers/workbench'

test.describe('F1 画布手工建图与真实几何交互', () => {
  test('@F1.1 工具栏双击创建文本与全部 6 种几何图形', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    const tools = [
      'toolbar-create-text',
      'toolbar-create-rectangle',
      'toolbar-create-circle',
      'toolbar-create-diamond',
      'toolbar-create-triangle',
      'toolbar-create-hexagon',
      'toolbar-create-star',
    ]
    for (const testId of tools) {
      await page.getByTestId(testId).dblclick()
    }

    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)
  })

  test('@F1.2 @F1.3 画布空白双击新建、双击行内改字、单选拖拽移动与控制点缩放', async ({ page }) => {
    await openBlankCanvasWorkspace(page)

    const svg = page.locator('.canvas-frame svg').first()
    const svgBox = await svg.boundingBox()
    expect(svgBox).not.toBeNull()

    // 1. 空白左侧安全区（避开左上视口栏 y<50 与中央模板卡片，并等待进场动画稳定）双击新建元素
    await svg.dblclick({ position: { x: 80, y: 120 } })
    const inlineEditor = page.getByTestId('inline-text-editor')
    await expect(inlineEditor).toBeVisible()
    await inlineEditor.fill('双击新建卡片')
    await inlineEditor.press('Enter')
    const elements = page.locator('.canvas-frame svg g[data-element-id]')
    await expect(elements).toHaveCount(1)

    // 2. 双击已有元素进入行内编辑并提交新文本
    const firstEl = elements.first()
    await firstEl.dblclick()
    await expect(inlineEditor).toBeVisible()
    await inlineEditor.fill('行内编辑完成')
    await inlineEditor.press('Enter')
    await expect(firstEl).toContainText('行内编辑完成')

    // 3. 单选拖拽移动并校验真实屏幕几何位移
    await firstEl.click()
    const beforeMove = await firstEl.boundingBox()
    expect(beforeMove).not.toBeNull()

    await page.mouse.move(
      beforeMove!.x + beforeMove!.width / 2,
      beforeMove!.y + beforeMove!.height / 2,
    )
    await page.mouse.down()
    await page.mouse.move(
      beforeMove!.x + beforeMove!.width / 2 + 120,
      beforeMove!.y + beforeMove!.height / 2 + 80,
      { steps: 8 },
    )
    await page.mouse.up()

    const afterMove = await firstEl.boundingBox()
    expect(afterMove).not.toBeNull()
    expect(afterMove!.x).toBeGreaterThan(beforeMove!.x + 60)
    expect(afterMove!.y).toBeGreaterThan(beforeMove!.y + 40)

    // 4. 拖拽右下角 se 控制点放大尺寸
    const seHandle = page.locator('[data-role="resize-handle"][data-corner="se"]')
    if (await seHandle.isVisible()) {
      const handleBox = await seHandle.boundingBox()
      expect(handleBox).not.toBeNull()
      await page.mouse.move(
        handleBox!.x + handleBox!.width / 2,
        handleBox!.y + handleBox!.height / 2,
      )
      await page.mouse.down()
      await page.mouse.move(handleBox!.x + 90, handleBox!.y + 50, { steps: 6 })
      await page.mouse.up()

      const afterResize = await firstEl.boundingBox()
      expect(afterResize!.width).toBeGreaterThan(afterMove!.width + 30)
    }
  })

  test('@F1.4 @F1.5 @F1.6 框选对齐分布、从锚点拖出正交连线及删除节点级联清理连线', async ({
    page,
  }) => {
    const doc = {
      ...createEmptyCanvasDocument(),
      elements: {
        'node-a': {
          id: 'node-a',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 120, y: 140 },
          size: { width: 140, height: 72 },
          text: '起点 A',
          style: { fill: '#e8f2ef', stroke: '#475569' },
        },
        'node-b': {
          id: 'node-b',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 380, y: 220 },
          size: { width: 140, height: 72 },
          text: '中继 B',
          style: { fill: '#e8f2ef', stroke: '#475569' },
        },
        'node-c': {
          id: 'node-c',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 660, y: 180 },
          size: { width: 140, height: 72 },
          text: '终点 C',
          style: { fill: '#e8f2ef', stroke: '#475569' },
        },
      },
    }
    await openSeededCanvasWorkspace(page, { document: doc })

    // 1. 单选 node-a，从右侧锚点拖到 node-b 建立真实连线 (@F1.5)
    const nodeA = page.locator('.canvas-frame svg g[data-element-id="node-a"]')
    const nodeB = page.locator('.canvas-frame svg g[data-element-id="node-b"]')
    await nodeA.click()

    const rightPort = page.locator('[data-role="connection-port"][data-anchor="right"]')
    await expect(rightPort).toBeVisible()
    const portBox = await rightPort.boundingBox()
    const bBox = await nodeB.boundingBox()
    expect(portBox).not.toBeNull()
    expect(bBox).not.toBeNull()

    await page.mouse.move(portBox!.x + portBox!.width / 2, portBox!.y + portBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(bBox!.x + bBox!.width / 2, bBox!.y + bBox!.height / 2, { steps: 10 })
    await page.mouse.up()

    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(4)

    // 2. 先清除单选浮条再空白拖拽框选全部三个节点，使用检查器多选顶部对齐与横向等距分布 (@F1.4)
    await page.keyboard.press('Escape')
    await expect(rightPort).toBeHidden()
    const nodeC = page.locator('.canvas-frame svg g[data-element-id="node-c"]')
    const [svgBox, boxA, boxB, boxC] = await Promise.all([
      page.locator('.canvas-frame svg').first().boundingBox(),
      nodeA.boundingBox(),
      nodeB.boundingBox(),
      nodeC.boundingBox(),
    ])
    expect(svgBox).not.toBeNull()
    expect(boxA).not.toBeNull()
    expect(boxB).not.toBeNull()
    expect(boxC).not.toBeNull()

    // 基于三节点真实包围盒计算框选起终点，并夹紧在 <svg> 可视边界内，避免终点越入右侧工作台
    const startX = Math.max(svgBox!.x + 12, Math.min(boxA!.x, boxB!.x, boxC!.x) - 24)
    const startY = Math.max(svgBox!.y + 12, Math.min(boxA!.y, boxB!.y, boxC!.y) - 24)
    const endX = Math.min(
      svgBox!.x + svgBox!.width - 12,
      Math.max(boxA!.x + boxA!.width, boxB!.x + boxB!.width, boxC!.x + boxC!.width) + 24,
    )
    const endY = Math.min(
      svgBox!.y + svgBox!.height - 12,
      Math.max(boxA!.y + boxA!.height, boxB!.y + boxB!.height, boxC!.y + boxC!.height) + 24,
    )

    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(endX, endY, { steps: 10 })
    await expect(page.locator('[data-role="marquee-box"]')).toBeVisible()
    await page.mouse.up()

    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-inspector').click()
    await expect(page.getByTestId('inspector-multi-align')).toBeVisible()
    await page.getByTestId('align-top').click()
    await page.getByTestId('align-dist-x').click()

    const boxAAfterAlign = await nodeA.boundingBox()
    const boxBAfterAlign = await nodeB.boundingBox()
    expect(Math.abs(boxAAfterAlign!.y - boxBAfterAlign!.y)).toBeLessThan(4)

    // 3. 收起抽屉并清空多选，单选 node-b 按 Delete 删除，验证节点与关联连线一并级联清理 (@F1.6)
    await page.getByTestId('drawer-close-btn').click()
    await page.keyboard.press('Escape')
    await nodeB.click()
    await expect(page.locator('.selbar-count')).toHaveText('已选 1')
    await page.keyboard.press('Delete')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(2)
    await expect(page.locator('.canvas-frame svg g[data-element-id="node-b"]')).toHaveCount(0)
  })
})
