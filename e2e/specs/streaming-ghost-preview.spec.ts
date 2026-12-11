import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { openExportMenu, sendPromptInRightAgent } from '../helpers/workbench'

test.describe('流式生长虚影（#201）', () => {
  test('@F4.12 真实 App 装配下工具参数流式吐出期间虚影递增、pointer-events:none、落库归零且导出剔除虚影层', async ({
    page,
  }) => {
    await page.goto('/?streamGhostDelayMs=160')
    await expect(page.locator('.canvas-stage')).toBeVisible()

    // 在浏览器内安装 MutationObserver，全程采样流式虚影计数、真实元素计数与样式属性
    await page.evaluate(() => {
      const ghostCounts: number[] = []
      let layerPointerEvents: string | null = null
      let ghostHasElementId = false
      let ghostOpacity: string | null = null
      let sawZeroRealWhileGhosting = false
      const sample = () => {
        const ghosts = document.querySelectorAll('[data-role="streaming-ghost"]')
        const count = ghosts.length
        if (count > 0 && ghostCounts[ghostCounts.length - 1] !== count) {
          ghostCounts.push(count)
          const layer = document.querySelector('[data-layer="streaming-ghosts"]')
          if (layer) layerPointerEvents = layer.getAttribute('pointer-events')
          const first = ghosts[0]
          if (first) {
            if (first.hasAttribute('data-element-id')) ghostHasElementId = true
            ghostOpacity = first.getAttribute('opacity')
          }
          if (document.querySelectorAll('.canvas-frame svg g[data-element-id]').length === 0) {
            sawZeroRealWhileGhosting = true
          }
        }
      }
      sample()
      const observer = new MutationObserver(sample)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
      ;(
        window as unknown as {
          __ghostProbe?: () => {
            ghostCounts: number[]
            layerPointerEvents: string | null
            ghostHasElementId: boolean
            ghostOpacity: string | null
            sawZeroRealWhileGhosting: boolean
          }
        }
      ).__ghostProbe = () => {
        observer.disconnect()
        return {
          ghostCounts,
          layerPointerEvents,
          ghostHasElementId,
          ghostOpacity,
          sawZeroRealWhileGhosting,
        }
      }
    })

    await sendPromptInRightAgent(page, '生成示例流程图')

    // 等待 6 个真实元素落库且虚影完全归零
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6, {
      timeout: 15_000,
    })
    await expect(page.locator('[data-role="streaming-ghost"]')).toHaveCount(0)

    const probe = await page.evaluate(() => {
      const fn = (
        window as unknown as {
          __ghostProbe?: () => {
            ghostCounts: number[]
            layerPointerEvents: string | null
            ghostHasElementId: boolean
            ghostOpacity: string | null
            sawZeroRealWhileGhosting: boolean
          }
        }
      ).__ghostProbe
      return fn?.()
    })

    expect(probe).toBeDefined()
    // 6 元素流程图按元素逐个吐出，虚影计数单调递增覆盖多个中间帧
    expect(probe!.ghostCounts.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < probe!.ghostCounts.length; i += 1) {
      expect(probe!.ghostCounts[i]!).toBeGreaterThan(probe!.ghostCounts[i - 1]!)
    }
    expect(probe!.layerPointerEvents).toBe('none')
    expect(probe!.ghostHasElementId).toBe(false)
    expect(probe!.ghostOpacity).toBe('0.4')
    expect(probe!.sawZeroRealWhileGhosting).toBe(true)

    // 验证独立导出 SVG 与 PNG 均正常产出且不含 streaming-ghosts 瞬态层
    await openExportMenu(page)
    const [svgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-svg-btn').click(),
    ])
    const svgPath = await svgDownload.path()
    expect(svgPath).not.toBeNull()
    const svgContent = readFileSync(svgPath!, 'utf8')
    expect(svgContent).not.toContain('data-layer="streaming-ghosts"')
    expect(svgContent).not.toContain('data-role="streaming-ghost"')

    await openExportMenu(page)
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-png-btn').click(),
    ])
    const pngPath = await pngDownload.path()
    expect(pngPath).not.toBeNull()
    const pngBytes = readFileSync(pngPath!)
    expect(pngBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      true,
    )
  })
})
