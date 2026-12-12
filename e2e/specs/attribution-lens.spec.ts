/**
 * 归因透镜（issue #195）真机 E2E 冒烟：
 * 1) 清空存储冷启动画布无归因色块 / 徽标，顶栏透镜默认关闭；显式开启后刷新保持；
 * 2) 透镜关闭时悬停抽屉执行记录轮次分组头，画布高亮的 id 集合恰好等于该轮 affectedIds 中现存元素，移开后消失；
 * 3) 瞬态高亮存活期间导出 SVG：不含叠加层，也不残留 Chromium 序列化下的 opacity / transition；
 * 4) 键盘 focus 与鼠标 hover 双槽隔离、失焦清理、审计条目悬停与抽屉切换后的清理。
 */

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { openBlankCanvasWorkspace, sendPromptInRightAgent } from '../helpers/workbench'

/** 画布上瞬态高亮外环标注的元素 id 集合（去重后排序） */
async function transientHighlightIds(page: Page): Promise<string[]> {
  return page
    .locator('[data-role="transient-highlight-ring"]')
    .evaluateAll((nodes) =>
      [...new Set(nodes.map((node) => node.getAttribute('data-transient-highlight-id') ?? ''))]
        .filter((id) => id !== '')
        .sort(),
    )
}

test.describe('归因透镜与瞬态高亮（#195）', () => {
  test('@F2.12 透镜默认关闭、显式开启刷新保持，悬停轮次与审计条目精确高亮且离开即清除', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    const toggle = page.getByTestId('attribution-toggle-btn')
    await expect(toggle).toHaveCount(0)
    await expect(page.getByTestId('attribution-legend')).toHaveCount(0)

    // 1. AI 生成流程图与手工新增节点构成混合归因画布，透镜仍保持关闭
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await page.getByTestId('toolbar-create-rectangle').dblclick()
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)
    await expect(page.locator('[data-role="attribution-badge"]')).toHaveCount(0)
    await expect(page.getByTestId('attribution-legend')).toHaveCount(0)

    // 2. 抽屉里执行记录轮次分组头：悬停时高亮该轮 affectedIds 中现存元素
    const drawer = page.getByTestId('right-workbench')
    const episodeHeader = drawer.getByTestId('exec-episode-header').first()
    await expect(episodeHeader).toBeVisible()
    const AI_ELEMENTS = '.canvas-frame svg g[data-element-id]:not([data-element-id^="el-id-"])'
    const episodeIds = await page
      .locator(AI_ELEMENTS)
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-element-id') ?? '').sort(),
      )
    expect(episodeIds.length).toBe(6)
    await episodeHeader.hover()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      episodeIds.length,
    )
    expect(await transientHighlightIds(page)).toEqual(episodeIds)

    // 3. 移开立即清除
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)

    // 4. 键盘 focus 轮次分组头触发高亮,鼠标离开不清掉仍持有的焦点来源
    await episodeHeader.focus()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      episodeIds.length,
    )
    await episodeHeader.hover()
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      episodeIds.length,
    )
    await page.keyboard.press('Tab')
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)

    // 5. 瞬态高亮存活期间导出（程序化 click 不移动焦点/鼠标，高亮不会提前清除）
    await episodeHeader.focus()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(
      episodeIds.length,
    )
    await expect(page.locator('[data-transient-dimmed="true"]').first()).toBeVisible()
    await page.getByTestId('canvas-more-btn').dispatchEvent('click')
    await page.getByTestId('canvas-more-export-item').dispatchEvent('click')
    await expect(page.getByTestId('export-popover')).toBeVisible()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').dispatchEvent('click'),
    ])
    const path = await download.path()
    expect(path).not.toBeNull()
    const svg = readFileSync(path!, 'utf8')
    expect(svg).not.toContain('data-layer="transient-highlight"')
    expect(svg).not.toContain('data-role="transient-highlight-ring"')
    expect(svg).not.toContain('data-transient-dimmed')
    // 真实 Chromium 的 CSSOM 序列化可能省略 transition 的默认 ease,导出净化不能依赖字符串全等
    expect(svg).not.toContain('opacity: 0.25')
    expect(svg).not.toContain('transition: opacity')
    await page.keyboard.press('Tab')
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)

    // 6. 操作时间线条目悬停高亮，切回 AI 协作标签后残留高亮被清理
    await page.getByTestId('right-tab-audit').click()
    await expect(page.getByTestId('audit-timeline')).toBeVisible()
    const auditCard = page.locator('[data-testid^="audit-entry-"]').first()
    await expect(auditCard).toBeVisible()
    await auditCard.hover()
    await expect(page.locator('[data-role="transient-highlight-ring"]').first()).toBeVisible()
    // 键盘 focus 独立于 hover 槽：鼠标离开后焦点高亮保持，失焦后才清除
    await auditCard.focus()
    await page.mouse.move(0, 0)
    await expect(page.locator('[data-role="transient-highlight-ring"]').first()).toBeVisible()
    await auditCard.evaluate((node) => (node as HTMLElement).blur())
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)
    await auditCard.hover()
    await expect(page.locator('[data-role="transient-highlight-ring"]').first()).toBeVisible()
    await page.getByTestId('right-tab-agent').click()
    await expect(page.locator('[data-role="transient-highlight-ring"]')).toHaveCount(0)

    // 7. 显式开启透镜：角标与图例出现，刷新后透镜与归因事务记录仍保持
    await page.mouse.move(0, 0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('attribution-legend')).toBeVisible()
    await page.reload()
    await expect(page.locator('.canvas-stage')).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-role="attribution-badge"]')).toHaveCount(7)
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(7)
  })
})
