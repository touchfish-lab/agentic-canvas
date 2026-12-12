import { expect, test } from '@playwright/test'
import { sendPromptInRightAgent } from '../helpers/workbench'

test.describe('F6 多人实时 WebSocket 协作、归因同步与断网离线重连收敛', () => {
  test('@F6.1 @F6.2 @F6.3 双浏览器上下文同房实时同步、三方归因呈现及单机离线切换重连收敛', async ({
    browser,
  }) => {
    const roomId = `e2e-room-${Date.now()}`
    const contextA = await browser.newContext()
    const contextB = await browser.newContext()

    try {
      const pageA = await contextA.newPage()
      const pageB = await contextB.newPage()

      // 1. 双端通过带 ?room= 参数的链接直接进入同一协作房间 (@F6.1)
      await pageA.goto(`/?room=${roomId}`)
      await pageB.goto(`/?room=${roomId}`)
      await expect(pageA.locator('.canvas-stage')).toBeVisible()
      await expect(pageB.locator('.canvas-stage')).toBeVisible()

      await expect(pageA.getByTestId('collab-menu-btn')).toContainText('协作 · 2')
      await expect(pageB.getByTestId('collab-menu-btn')).toContainText('协作 · 2')

      await pageA.getByTestId('collab-menu-btn').click()
      await expect(pageA.getByTestId('collab-peer-list')).toBeVisible()
      await pageA.getByTestId('collab-copy-link-btn').click()
      await pageA.getByTestId('collab-menu-btn').click()

      // 2. 端 A 发起 AI 流程创建 + 手工创建图形，端 B 毫秒级同步全部 7 个元素 (@F6.2)
      await sendPromptInRightAgent(pageA, '生成示例流程图')
      await expect(pageA.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
      await expect(pageB.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

      await pageA.getByTestId('toolbar-create-diamond').dblclick()
      await expect(pageB.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)

      // 端 B 开启归因图例，验证可识别协作者与 AI 元素
      const legendB = pageB.getByTestId('attribution-legend')
      if (!(await legendB.isVisible())) {
        await pageB.getByTestId('attribution-toggle-btn').click()
      }
      await expect(legendB).toBeVisible()

      // 端 B 手工新增一个节点,使其成为「最后有效写入者」可识别的远程元素
      await pageB.getByTestId('toolbar-create-rectangle').dblclick()
      await expect(pageA.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(8)
      const remoteElementId = await pageA
        .locator('.canvas-frame svg g[data-element-id][data-type="shape"]')
        .last()
        .getAttribute('data-element-id')

      // 归因透镜(#195):A 悬停 B 的协作者列表行,高亮 B 最近修改的元素且不影响对端
      await pageA.getByTestId('collab-menu-btn').click()
      const peerRows = pageA.locator('[data-testid="collab-peer-row"]')
      const bRow = peerRows.filter({ hasNotText: '（我）' }).first()
      await expect(bRow).toBeVisible()
      await bRow.hover()
      await expect(pageA.locator('[data-role="transient-highlight-ring"]')).toHaveCount(1)
      expect(
        await pageA
          .locator('[data-role="transient-highlight-ring"]')
          .getAttribute('data-transient-highlight-id'),
      ).toBe(remoteElementId)
      await expect(pageB.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)
      await pageA.mouse.move(0, 0)
      await expect(pageA.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)
      // 键盘 focus 独立于 hover 槽：悬停后移开只清 hover，focus 高亮保持到失焦
      await bRow.focus()
      await bRow.hover()
      await pageA.mouse.move(0, 0)
      await expect(pageA.locator('[data-role="transient-highlight-ring"]')).toHaveCount(1)
      await bRow.evaluate((node) => (node as HTMLElement).blur())
      await expect(pageA.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)
      await pageA.getByTestId('collab-menu-btn').click()

      // 3. 端 B 切换单机离线（或网络隔离），两端各自新增独立节点后切回协作重连收敛 (@F6.3)
      await pageB.getByTestId('collab-menu-btn').click()
      await pageB.getByTestId('collab-toggle-btn').click()
      await pageB.getByTestId('collab-menu-btn').click()
      await expect(pageA.getByTestId('collab-menu-btn')).toContainText('协作 · 1')

      // 离线期间：端 A 新增圆形，端 B 新增星形
      await pageA.getByTestId('toolbar-create-circle').dblclick()
      await pageB.getByTestId('toolbar-create-star').dblclick()
      await expect(pageA.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(9)
      await expect(pageB.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(9)

      // 端 B 重新开启协作入房，双向补齐各自增量至 10 个元素一致
      await pageB.getByTestId('collab-menu-btn').click()
      await pageB.getByTestId('collab-toggle-btn').click()
      await pageB.getByTestId('collab-menu-btn').click()

      await expect(pageA.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(10)
      await expect(pageB.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(10)
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })
})
