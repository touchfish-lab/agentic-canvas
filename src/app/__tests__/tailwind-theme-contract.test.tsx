import { compile } from 'tailwindcss'
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { applyThemePresetCssVars, THEME_PRESETS } from '../themePresets'

// #259 迁移前的背景、正文、强调色，避免用同一份配置同时生成期望值和实测值。
const baseline = {
  'swiss-daylight': ['#f7f6f2', '#1c1b18', '#2d4a5e'],
  'warm-paper': ['#f8f6f1', '#1f1e1c', '#c4552d'],
  'editorial-ivory': ['#faf8f4', '#111111', '#b8332a'],
  'muji-sketch': ['#fcfbf8', '#262626', '#262626'],
  'linear-graphite': ['#111215', '#f0f1f4', '#e8eaef'],
  'warm-espresso': ['#181614', '#ece6dc', '#d4954a'],
  'obsidian-focus': ['#111111', '#f5f5f7', '#f5f5f7'],
  'cyanotype-blueprint': ['#0e203c', '#f8fafc', '#f5c451'],
}

it('实际编译 @theme inline 后工具类仍读取工作台变量', async () => {
  const css = readFileSync(resolve(import.meta.dirname, '../styles.css'), 'utf8')
  const block = css.match(/@theme inline\s*\{[^}]+\}/)?.[0]
  expect(block).toBeDefined()
  const compiler = await compile(`${block}\n@tailwind utilities;`)
  const utilities = compiler.build(['bg-bg', 'text-text', 'border-accent'])
  expect(utilities).toContain('background-color: var(--ac-bg, var(--bg))')
  expect(utilities).toContain('color: var(--ac-text, var(--text))')
  expect(utilities).toContain('border-color: var(--ac-accent, var(--accent))')
  expect(css).not.toContain('tailwindcss/preflight')
})

it('同一工作台切换八套主题后保留迁移前的配色', () => {
  const shell = document.createElement('div')
  expect(THEME_PRESETS).toHaveLength(8)
  for (const preset of THEME_PRESETS) {
    applyThemePresetCssVars(shell, preset)
    const values = ['--ac-bg', '--ac-text', '--ac-accent'].map((key) =>
      shell.style.getPropertyValue(key),
    )
    expect(values, preset.id).toEqual(baseline[preset.id])
  }
})
