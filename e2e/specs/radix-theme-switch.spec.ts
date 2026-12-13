import { expect, test } from '@playwright/test'
import { THEME_PRESETS } from '../../src/app/themePresets'
import { switchThemePreset } from '../helpers/a11y'
import { openBlankCanvasWorkspace } from '../helpers/workbench'

for (const preset of THEME_PRESETS) {
  test(`@F9.1 ${preset.name} 下设置开关保留原尺寸、滑块位置与主题强调色`, async ({ page }) => {
    await openBlankCanvasWorkspace(page)
    await switchThemePreset(page, preset.id)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByTestId('settings-nav-behavior').click()
    const toggle = page.getByTestId('settings-attribution-switch')
    const thumb = toggle.locator('[data-slot="switch-thumb"]')
    await expect(toggle).toHaveCSS('width', '38px')
    await expect(toggle).toHaveCSS('height', '21px')
    await expect(thumb).toHaveCSS('width', '15px')
    await expect(thumb).toHaveCSS('height', '15px')
    if (await toggle.isChecked()) await toggle.click()
    await expect(thumb).toHaveAttribute('data-state', 'unchecked')
    await expect(thumb).toHaveCSS('transform', 'none')
    await toggle.press('Space')
    await expect(toggle).toBeChecked()
    await expect(thumb).toHaveAttribute('data-state', 'checked')
    await expect(thumb).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 17, 0)')
    const rgb = [1, 3, 5].map((i) => Number.parseInt(preset.shell.accent.slice(i, i + 2), 16))
    await expect(toggle).toHaveCSS('background-color', `rgb(${rgb.join(', ')})`)
  })
}
