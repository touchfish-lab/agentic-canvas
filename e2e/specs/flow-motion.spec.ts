import { expect, test } from '@playwright/test'
import { sendPromptInRightAgent } from '../helpers/workbench'

for (const mode of ['stream', 'fast', 'reduce', 'missing'] as const) {
  test(`流程图生成反馈与清理 · ${mode}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference' })
    await page.goto(mode === 'fast' ? '/?streamGhostDelayMs=0' : '/?streamGhostDelayMs=100')
    await page.locator('.canvas-stage').waitFor()
    const events: string[] = []
    await page.exposeFunction('recordFlowMotion', (key: string) => events.push(key))
    await page.evaluate((missing) => {
      const animate = SVGElement.prototype.animate
      if (missing) {
        Object.defineProperty(SVGElement.prototype, 'animate', { value: undefined })
        return
      }
      SVGElement.prototype.animate = function (frames, options) {
        const animation = animate.call(this, frames, options)
        const first = (animation.effect as KeyframeEffect).getKeyframes()[0]
        const ghost = this.closest('[data-ghost-key]')
        const record = (window as unknown as { recordFlowMotion: (key: string) => void })
          .recordFlowMotion
        if (ghost && (first?.opacity || first?.strokeDashoffset)) {
          record(ghost.getAttribute('data-ghost-key') ?? '')
        }
        if (this.closest('[data-role="creation-traces"]') && first?.strokeDashoffset) {
          const lines = this.ownerSVGElement?.querySelectorAll('[data-role="connector-line"]') ?? []
          record(
            Array.from(lines).some((line) => line.getAttribute('d') === this.getAttribute('d'))
              ? 'trace'
              : 'wrong',
          )
        }
        return animation
      }
    }, mode === 'missing')
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)
    await expect(page.locator('[data-role="streaming-ghost"]')).toHaveCount(0)
    if (mode === 'stream' || mode === 'fast') {
      await expect.poll(() => events.includes('trace')).toBe(true)
      expect(events).not.toContain('wrong')
      if (mode === 'stream') {
        const keys = events.filter((key) => key !== 'trace')
        expect(keys).toHaveLength(6)
        expect(new Set(keys).size).toBe(6)
      }
    } else {
      await expect(page.locator('[data-role="creation-traces"]')).toBeAttached()
      expect(events).toEqual([])
    }
    await expect(page.locator('[data-role="creation-traces"] path')).toHaveCount(0)
  })
}
