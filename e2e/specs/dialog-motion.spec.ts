import { expect, test } from '@playwright/test'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

test('命令面板每次打开仅播放一次入场，减弱动态效果时直接显示', async ({ page }) => {
  await openBlankCanvasWorkspace(page)
  // 记录真实播放的动画，避免依赖 150ms 内完成断言。
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options)
      if (this instanceof HTMLElement && this.matches('.command-dialog, .command-backdrop')) {
        const effect = animation.effect as KeyframeEffect
        const first = effect.getKeyframes()[0]
        const property = first?.scale ? 'scale' : 'opacity'
        this.dataset.played = (this.dataset.played ?? '') + property + effect.getTiming().duration
      }
      return animation
    }
  })
  const dialog = page.getByTestId('command-palette')
  const backdrop = page.locator('.command-backdrop')
  for (const reducedMotion of ['no-preference', 'no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion })
    await page.keyboard.press('Control+k')
    await page.getByTestId('command-palette-input').fill('主题')
    const reduced = reducedMotion === 'reduce'
    expect(await dialog.getAttribute('data-played')).toBe(reduced ? null : 'opacity150scale150')
    expect(await backdrop.getAttribute('data-played')).toBe(reduced ? null : 'opacity150')
    await page.keyboard.press('Escape')
    await expect(backdrop).toHaveCount(0)
  }
})
