/**
 * 画布元素拖入指令栏生成引用 Chip + 同源上下文光圈（issue #198）真机 E2E 验收用例：
 * 1) 单选拖拽 1 个元素到统一指令栏松手：目标高亮、新增对应 Chip、元素位置不变、撤销按钮仍禁用（零事务）；
 * 2) 多选 3 个元素拖入生成 3 个 Chip；再次拖入其中 1 个不重复添加；
 * 3) 拖到画布内其他位置时仍是正常移动（位置改变且撤销可用）；
 * 4) Chip 存在时画布渲染淡虚线上下文光圈（pointer-events="none"），Chip 清空后光圈消失；
 * 5) 协作房间中，端 A 拖拽引用不向端 B 广播任何操作，端 B 文档与坐标保持完全不变。
 */

import { expect, test, type Locator, type Page } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { openSeededCanvasWorkspace } from '../helpers/workbench'

async function dragCenterTo(page: Page, source: Locator, targetX: number, targetY: number) {
  const box = await source.boundingBox()
  expect(box).not.toBeNull()
  const sx = box!.x + box!.width / 2
  const sy = box!.y + box!.height / 2
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move((sx + targetX) / 2, (sy + targetY) / 2, { steps: 6 })
  await page.mouse.move(targetX, targetY, { steps: 6 })
}

async function readShapePosition(locator: Locator) {
  return locator.evaluate((el) => {
    const rect = el.querySelector('rect')
    if (rect !== null && rect.hasAttribute('x') && rect.hasAttribute('y')) {
      return { x: Number(rect.getAttribute('x')), y: Number(rect.getAttribute('y')) }
    }
    const b = (el as SVGGraphicsElement).getBBox()
    return { x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100 }
  })
}

test.describe('画布元素拖入指令栏引用 + 上下文光圈（#198）', () => {
  test('@F4.11 单选/多选拖入去重生成 Chip、零事务回弹、画布内正常拖动回归与上下文光圈显隐', async ({
    page,
  }) => {
    const baseDoc = createEmptyCanvasDocument({ id: 'e2e-drag-ref', title: '拖拽引用与光圈' })
    const elements: Record<string, ReturnType<typeof Object.assign>> = {}
    for (let i = 0; i < 10; i += 1) {
      const id = `node-${i + 1}`
      elements[id] = {
        id,
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 140 + (i % 5) * 230, y: 120 + Math.floor(i / 5) * 180 },
        size: { width: 150, height: 64 },
        text: `节点 ${i + 1}`,
        style: {},
      }
    }
    await openSeededCanvasWorkspace(page, {
      document: { ...baseDoc, elements },
    })

    const commandBar = page.getByTestId('command-bar-docked')
    await expect(commandBar).toBeVisible()
    const dropBox = (await commandBar.boundingBox())!
    const dropX = dropBox.x + dropBox.width / 2
    const dropY = dropBox.y + dropBox.height / 2

    // 初始无 Chip：无上下文光圈
    await expect(page.locator('[data-role="context-halo"]')).toHaveCount(0)

    const node1 = page.locator('g[data-element-id="node-1"]')
    const node2 = page.locator('g[data-element-id="node-2"]')
    const node3 = page.locator('g[data-element-id="node-3"]')
    const posBefore1 = await readShapePosition(node1)
    const undoBtn = page.getByRole('button', { name: '撤销' })
    await expect(undoBtn).toBeDisabled()

    // 1. 单选把 node-1 拖到统一指令栏上：悬停高亮（包含虚线边框样式），松手新增 Chip、元素位置不变、零事务
    await dragCenterTo(page, node1, dropX, dropY)
    await expect(commandBar).toHaveAttribute('data-context-drop-active', 'true')
    const hoverBorderStyle = await commandBar.evaluate(
      (el) => window.getComputedStyle(el).borderStyle,
    )
    expect(hoverBorderStyle).toBe('dashed')
    await page.mouse.up()

    await expect(commandBar).not.toHaveAttribute('data-context-drop-active', 'true')
    await expect(commandBar.getByTestId('mention-chip-node-1')).toBeVisible()
    const posAfter1 = await readShapePosition(node1)
    expect(posAfter1).toEqual(posBefore1)
    await expect(undoBtn).toBeDisabled()

    // 上下文光圈出现且 pointer-events="none"
    const halos = page.locator('[data-role="context-halo"]')
    expect(await halos.count()).toBeGreaterThan(0)
    await expect(halos.first()).toHaveAttribute('pointer-events', 'none')

    // 2. 清空 Chip 并取消选区：光圈消失
    await commandBar.getByTestId('mention-chip-node-1').getByRole('button').click()
    await page.keyboard.press('Escape')
    await expect(commandBar.locator('[data-testid^="mention-chip-"]')).toHaveCount(0)
    await expect(commandBar.locator('[data-testid^="selection-chip-"]')).toHaveCount(0)
    await expect(halos).toHaveCount(0)

    // 3. 多选 3 个元素拖入：生成 3 个 Chip，零事务；再次拖入其中 1 个不会重复添加
    await node1.click()
    await node2.click({ modifiers: ['Shift'] })
    await node3.click({ modifiers: ['Shift'] })
    await dragCenterTo(page, node1, dropX, dropY)
    await page.mouse.up()

    await expect(commandBar.getByTestId('mention-chip-node-1')).toBeVisible()
    await expect(commandBar.getByTestId('mention-chip-node-2')).toBeVisible()
    await expect(commandBar.getByTestId('mention-chip-node-3')).toBeVisible()
    await expect(commandBar.locator('[data-testid^="mention-chip-"]')).toHaveCount(3)
    await expect(undoBtn).toBeDisabled()

    // 取消选择后再次单独拖入 node-2：去重仍保持 3 个 Chip
    await page.keyboard.press('Escape')
    await dragCenterTo(page, node2, dropX, dropY)
    await page.mouse.up()
    await expect(commandBar.locator('[data-testid^="mention-chip-"]')).toHaveCount(3)

    // 4. 拖到画布内其他位置仍是正常移动（回归）：位置明显改变且撤销按钮启用
    await page.keyboard.press('Escape')
    const node5 = page.locator('g[data-element-id="node-5"]')
    const before5 = (await node5.boundingBox())!
    await dragCenterTo(
      page,
      node5,
      before5.x + before5.width / 2 + 80,
      before5.y + before5.height / 2 + 60,
    )
    await page.mouse.up()

    const after5 = (await node5.boundingBox())!
    expect(Math.hypot(after5.x - before5.x, after5.y - before5.y)).toBeGreaterThan(20)
    await expect(undoBtn).toBeEnabled()
  })

  test('@F4.11 协作房间中拖拽引用不向对端广播任何操作，对端画布文档与坐标完全不变', async ({
    browser,
  }) => {
    const roomId = `e2e-drag-ref-collab-${Date.now()}`
    const contextA = await browser.newContext()
    const contextB = await browser.newContext()

    try {
      const pageA = await contextA.newPage()
      const pageB = await contextB.newPage()

      await pageA.goto(`/?room=${roomId}`)
      await pageB.goto(`/?room=${roomId}`)
      await expect(pageA.getByTestId('collab-menu-btn')).toContainText('协作 · 2')
      await expect(pageB.getByTestId('collab-menu-btn')).toContainText('协作 · 2')

      // 端 A 创建 2 个图形并等待端 B 同步
      await pageA.getByTestId('toolbar-create-rectangle').dblclick()
      await pageA.getByTestId('toolbar-create-diamond').dblclick()
      await expect(pageA.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(2)
      await expect(pageB.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(2)

      // 记录端 B 同步后的完整节点画布逻辑坐标（精确 SVG getBBox，不受视口过渡影响）
      const readPeerSnapshot = async (p: Page) =>
        p.locator('.canvas-frame svg g[data-element-id]').evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = (node as SVGGraphicsElement).getBBox()
            return {
              id: node.getAttribute('data-element-id'),
              x: Math.round(box.x * 100) / 100,
              y: Math.round(box.y * 100) / 100,
            }
          }),
        )
      const peerBefore = await readPeerSnapshot(pageB)

      // 打开端 B 的操作日志记录同步后的事务总数，确认后续端 A 拖拽引用不产生任何新事务广播
      await pageB.getByTestId('toggle-right-workbench-btn').click()
      await pageB.getByTestId('right-tab-audit').click()
      const auditFilterAllB = pageB.getByTestId('audit-filter-all')
      await expect(auditFilterAllB).toBeVisible()
      const auditEntriesB = pageB.locator('[data-testid^="audit-entry-"]')
      // 先断言端 B 已同步至少 2 条创建事务，避免选择器失效时 0 === 0 空转
      await expect.poll(() => auditEntriesB.count()).toBeGreaterThanOrEqual(2)
      const peerAuditBefore = (await auditFilterAllB.textContent())?.trim()
      const peerAuditCountBefore = await auditEntriesB.count()
      expect(peerAuditCountBefore).toBeGreaterThanOrEqual(2)

      // 端 A 把第 1 个节点拖入统一指令栏生成引用 Chip（通过统一 data-context-drop 属性定位）
      const commandBarA = pageA.locator('[data-context-drop="command-bar"]')
      await expect(commandBarA).toBeVisible()
      const dropBoxA = (await commandBarA.boundingBox())!
      const firstNodeA = pageA.locator('.canvas-frame svg g[data-element-id]').first()
      const firstId = (await firstNodeA.getAttribute('data-element-id'))!

      await dragCenterTo(
        pageA,
        firstNodeA,
        dropBoxA.x + dropBoxA.width / 2,
        dropBoxA.y + dropBoxA.height / 2,
      )
      await expect(commandBarA).toHaveAttribute('data-context-drop-active', 'true')
      await pageA.mouse.up()

      await expect(commandBarA.getByTestId(`mention-chip-${firstId}`)).toBeVisible()
      // 验证端 B 文档坐标、操作日志总数与条目数均无任何新增协作事务
      await expect
        .poll(async () => ({
          snapshot: await readPeerSnapshot(pageB),
          audit: (await auditFilterAllB.textContent())?.trim(),
          auditCount: await auditEntriesB.count(),
        }))
        .toEqual({
          snapshot: peerBefore,
          audit: peerAuditBefore,
          auditCount: peerAuditCountBefore,
        })

      // 正向对照：在端 A 对第 2 个节点执行一次真实画布内拖拽，等待端 B 审计计数精确 +1
      // （若先前拖入引用曾漏发事务，此处端 B 总计数将 >= +2 且第 1 个节点坐标会偏移）
      await pageA.keyboard.press('Escape')
      const secondNodeA = pageA.locator('.canvas-frame svg g[data-element-id]').nth(1)
      const secondId = (await secondNodeA.getAttribute('data-element-id'))!
      const secondBoxA = (await secondNodeA.boundingBox())!
      await dragCenterTo(
        pageA,
        secondNodeA,
        secondBoxA.x + secondBoxA.width / 2 + 80,
        secondBoxA.y + secondBoxA.height / 2 + 60,
      )
      await pageA.mouse.up()

      await expect.poll(() => auditEntriesB.count()).toBe(peerAuditCountBefore + 1)
      const peerAfterControl = await readPeerSnapshot(pageB)
      const peerFirstBefore = peerBefore.find((item) => item.id === firstId)
      const peerFirstAfter = peerAfterControl.find((item) => item.id === firstId)
      const peerSecondBefore = peerBefore.find((item) => item.id === secondId)
      const peerSecondAfter = peerAfterControl.find((item) => item.id === secondId)
      expect(peerFirstAfter).toEqual(peerFirstBefore)
      expect(peerSecondBefore).toBeDefined()
      expect(peerSecondAfter).toBeDefined()
      expect(
        Math.hypot(
          peerSecondAfter!.x - peerSecondBefore!.x,
          peerSecondAfter!.y - peerSecondBefore!.y,
        ),
      ).toBeGreaterThan(20)
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })
})
