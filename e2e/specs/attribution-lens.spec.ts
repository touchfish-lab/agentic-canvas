/**
 * 归因透镜（issue #195）真机 E2E 冒烟：
 * 1) 清空存储冷启动画布无归因色块 / 徽标，顶栏透镜默认关闭；显式开启后刷新保持；
 * 2) 透镜关闭时悬停抽屉执行记录轮次分组头，画布高亮的 id 集合恰好等于该轮 affectedIds，移开后消失；
 * 3) 常规导出路径的 SVG 不含瞬态高亮叠加层（导出净化另由单元测试覆盖悬停态）。
 */

import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

/** 画布上瞬态高亮外环标注的元素 id 集合（按 DOM 顺序去重） */
async function transientHighlightIds(page: import('@playwright/test').Page): Promise<string[]> {
  return page
    .locator('[data-role="transient-highlight-ring"]')
    .evaluateAll((nodes) =>
      [...new Set(nodes.map((node) => node.getAttribute('data-transient-highlight-id') ?? ''))]
        .filter((id) => id !== '')
        .sort(),
    )
}

test.describe('归因透镜与瞬态高亮（#195）', () => {
  test('@F2.12 透镜默认关闭、显式开启刷新保持，悬停轮次精确高亮且离开即清除', async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    const toggle = page.getByTestId('attribution-toggle-btn')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('attribution-legend')).toHaveCount(0)

    // 1. AI 生成流程图与手工新增节点构成混合归因画布，透镜仍保持关闭
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await page.getByTestId('toolbar-create-rectangle').click()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)
    await expect(page.locator('[data-role="attribution-badge"]')).toHaveCount(0)
    await expect(page.getByTestId('attribution-legend')).toHaveCount(0)

    // 2. 抽屉里执行记录轮次分组头：悬停时高亮该轮 affectedIds 并集
    const drawer = page.getByTestId('right-workbench')
    const episodeGroup = drawer
      .locator('[data-testid="inline-exec-episode-group"], [data-testid="exec-episode-header"]')
      .first()
    await expect(episodeGroup).toBeVisible()
    const expectedIds = await drawer
      .locator('[data-episode]')
      .first()
      .locator('.exec-ref')
      .evaluateAll((nodes) =>
        [...new Set(nodes.map((node) => node.getAttribute('title') ?? ''))]
          .filter((id) => id !== '')
          .sort(),
      )
    expect(expectedIds.length).toBeGreaterThan(0)
    await episodeGroup.hover()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      expectedIds.length,
    )
    expect(await transientHighlightIds(page)).toEqual(expectedIds)

    // 3. 移开后高亮立即清除；悬停期间导出的 SVG 不含叠加层
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)
    await episodeGroup.hover()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      expectedIds.length,
    )
    await page.getByTestId('canvas-more-btn').click()
    await page.getByTestId('canvas-more-export-item').click()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const path = await download.path()
    expect(path).not.toBeNull()
    const svg = readFileSync(path!, 'utf8')
    expect(svg).not.toContain('data-layer="transient-highlight"')
    expect(svg).not.toContain('data-role="transient-highlight-ring"')
    expect(svg).not.toContain('data-transient-dimmed')

    // 4. 显式开启透镜：角标与图例出现，刷新后仍保持开启
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('attribution-legend')).toBeVisible()
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-role="attribution-badge"]')).toHaveCount(7)
  })
})
