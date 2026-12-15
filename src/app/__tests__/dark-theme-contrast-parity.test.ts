/**
 * 深色主题文字对比度契约（issue #143）的单元级守护：
 * 1) themes.css 的深色作用域必须把遗留基础变量映射到当前预设的语义变量，并保留与 :root 一致的回退值；
 * 2) 映射后的关键「文字 / 底色」组合在 4 套深色预设下都满足 WCAG AA（正文 ≥ 4.5:1，头像首字与选中勾号 ≥ 3:1）；
 * 3) 浅色预设的对应组合不因 Mock 标题改随画布主题而跌破 4.5:1。
 * 真实浏览器中的最终度量见 e2e/specs/f9-ux-audit/issue-143-dark-contrast.spec.ts。
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DARK_THEME_PRESETS, LIGHT_THEME_PRESETS, type ThemePreset } from '../themePresets'

const HERE = dirname(fileURLToPath(import.meta.url))
const BASE_CSS = readFileSync(resolve(HERE, '../styles.css'), 'utf8')
const THEMES_CSS = readFileSync(resolve(HERE, '../styles/themes.css'), 'utf8')
const DARK_SCOPE_SELECTOR = ".app-shell[data-theme='dark']"

/** 正文及格线与图形及格线（WCAG 2.x AA） */
const TEXT_MIN = 4.5
const GRAPHIC_MIN = 3

type Rgba = readonly [number, number, number, number]

/** 取出某个选择器对应的声明块（这些块内没有嵌套花括号）；先剥掉注释，避免注释里的冒号与分号干扰切分 */
function parseBlock(sourceCss: string, selector: string): Record<string, string> {
  const css = sourceCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const start = css.indexOf(`${selector} {`)
  expect(start, `未找到选择器 ${selector}`).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  const body = css.slice(open + 1, close)
  const declarations: Record<string, string> = {}
  for (const raw of body.split(';')) {
    const index = raw.indexOf(':')
    if (index <= 0) continue
    declarations[raw.slice(0, index).trim()] = raw.slice(index + 1).trim()
  }
  return declarations
}

function parseColor(color: string): Rgba {
  const value = color.trim().toLowerCase()
  const hex6 = /^#([0-9a-f]{6})$/.exec(value)
  if (hex6) {
    return [
      Number.parseInt(hex6[1]!.slice(0, 2), 16),
      Number.parseInt(hex6[1]!.slice(2, 4), 16),
      Number.parseInt(hex6[1]!.slice(4, 6), 16),
      1,
    ]
  }
  const hex3 = /^#([0-9a-f]{3})$/.exec(value)
  if (hex3) {
    const [r, g, b] = hex3[1]!.split('').map((char) => Number.parseInt(char + char, 16))
    return [r!, g!, b!, 1]
  }
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value)
  if (rgba) {
    const parts = rgba[1]!
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number)
    if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
      return [parts[0]!, parts[1]!, parts[2]!, parts.length > 3 ? parts[3]! : 1]
    }
  }
  throw new Error(`无法解析颜色：${color}`)
}

/** 半透明上层叠在不透明下层上的合成色 */
function blend(top: Rgba, bottom: Rgba): Rgba {
  const alpha = top[3] + bottom[3] * (1 - top[3])
  const mix = (index: number) =>
    (top[index]! * top[3] + bottom[index]! * bottom[3] * (1 - top[3])) / alpha
  return [mix(0), mix(1), mix(2), alpha]
}

function luminance(color: Rgba): number {
  const channel = (value: number) => {
    const s = value / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2])
}

function contrast(left: Rgba, right: Rgba): number {
  const a = luminance(left)
  const b = luminance(right)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function contrastOn(foreground: string, background: string): number {
  return contrast(parseColor(foreground), parseColor(background))
}

/** 前景压在「半透明强调色浅底叠在不透明底色」上的对比度 */
function contrastOverTint(foreground: string, tint: string, surface: string): number {
  return contrast(parseColor(foreground), blend(parseColor(tint), parseColor(surface)))
}

const DARK_SCOPE = parseBlock(THEMES_CSS, DARK_SCOPE_SELECTOR)
const ROOT_SCOPE = parseBlock(BASE_CSS, ':root')

/** 遗留基础变量 → 预设语义变量 的预期映射 */
const DARK_VARIABLE_MAPPING: Readonly<Record<string, string>> = {
  '--bg': '--ac-bg',
  '--bg-2': '--ac-panel-2',
  '--sidebar': '--ac-panel',
  '--surface': '--ac-elevated',
  '--surface-2': '--ac-panel-2',
  '--surface-3': '--ac-elevated',
  '--line': '--ac-line',
  '--line-strong': '--ac-line-strong',
  '--text': '--ac-text',
  '--ink': '--ac-text',
  '--muted': '--ac-muted',
  '--dim': '--ac-muted',
  '--canvas': '--ac-canvas-bg',
}

/** 深色作用域成对改写的状态色：文字压在同色半透明底上 */
const STATUS_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['--success', '--success-soft'],
  ['--danger', '--danger-soft'],
  ['--warning', '--warning-soft'],
]

describe('深色作用域基础变量映射契约', () => {
  it('遗留基础变量全部映射到预设语义变量，并保留与 :root 一致的浅色回退值', () => {
    for (const [base, token] of Object.entries(DARK_VARIABLE_MAPPING)) {
      const declaration = DARK_SCOPE[base]
      expect(declaration, `${DARK_SCOPE_SELECTOR} 缺少 ${base}`).toBeDefined()
      const match = /^var\((--ac-[a-z0-9-]+),\s*(.+)\)$/.exec(declaration!)
      expect(match, `${base} 应映射到预设变量并带回退值：${declaration}`).not.toBeNull()
      expect(match![1], `${base} 的映射目标`).toBe(token)
      // 首帧预设变量尚未写入时沿用 :root 的浅色取值
      expect(match![2], `${base} 的回退值`).toBe(ROOT_SCOPE[base])
    }
  })

  it('状态色成对改写为深色底可读的浅色文字与半透明底', () => {
    for (const [text, soft] of STATUS_PAIRS) {
      expect(DARK_SCOPE[text], `${DARK_SCOPE_SELECTOR} 缺少 ${text}`).toBeDefined()
      const softColor = parseColor(DARK_SCOPE[soft]!)
      expect(softColor[3], `${soft} 应为半透明底`).toBeGreaterThan(0)
      expect(softColor[3], `${soft} 应为半透明底`).toBeLessThan(1)
    }
    // 4 套深色预设下状态文字都达标（各取一层不透明底色）
    for (const preset of DARK_THEME_PRESETS) {
      for (const [text, soft] of STATUS_PAIRS) {
        for (const surface of [preset.shell.panel, preset.shell.panel2, preset.shell.elevated]) {
          expect(
            contrastOverTint(DARK_SCOPE[text]!, DARK_SCOPE[soft]!, surface),
            `${preset.id} ${text} 压在 ${soft} 上`,
          ).toBeGreaterThanOrEqual(TEXT_MIN)
        }
      }
    }
  })
})

describe('深色预设关键文字与底色组合满足 WCAG AA', () => {
  const surfaces = (preset: ThemePreset): ReadonlyArray<readonly [string, string]> => [
    ['bg', preset.shell.bg],
    ['panel', preset.shell.panel],
    ['panel-2', preset.shell.panel2],
    ['elevated', preset.shell.elevated],
  ]

  for (const preset of DARK_THEME_PRESETS) {
    it(`${preset.id}：主文字与次要文字在各层底色上都不低于 4.5:1`, () => {
      for (const [name, surface] of surfaces(preset)) {
        expect(contrastOn(preset.shell.text, surface), `主文字 on ${name}`).toBeGreaterThanOrEqual(
          TEXT_MIN,
        )
        expect(
          contrastOn(preset.shell.muted, surface),
          `次要文字 on ${name}`,
        ).toBeGreaterThanOrEqual(TEXT_MIN)
      }
    })

    it(`${preset.id}：头像首字与下拉选中勾号不低于 3:1，选中项与元素标签文字不低于 4.5:1`, () => {
      const { text, accent, accentText, accentSoft, elevated, panel2 } = preset.shell
      // 头像：强调色实底压强调色文字
      expect(contrastOn(accentText, accent), '头像首字').toBeGreaterThanOrEqual(GRAPHIC_MIN)
      // 起始页模式下拉的选中项：勾号取强调色
      expect(contrastOverTint(accent, accentSoft, elevated), '选中勾号').toBeGreaterThanOrEqual(
        GRAPHIC_MIN,
      )
      // 选中项标题、执行记录元素标签：主文字压强调色浅底
      expect(contrastOverTint(text, accentSoft, elevated), '选中项标题').toBeGreaterThanOrEqual(
        TEXT_MIN,
      )
      expect(contrastOverTint(text, accentSoft, panel2), '元素标签').toBeGreaterThanOrEqual(
        TEXT_MIN,
      )
    })
  }
  it('4 套深色预设各有自己的取值，不会退化成同一套灰色', () => {
    const fingerprints = DARK_THEME_PRESETS.map(
      (preset) => `${preset.shell.panel}|${preset.shell.panel2}|${preset.shell.elevated}`,
    )
    expect(new Set(fingerprints).size).toBe(DARK_THEME_PRESETS.length)
    expect(new Set(DARK_THEME_PRESETS.map((preset) => preset.shell.accent)).size).toBe(
      DARK_THEME_PRESETS.length,
    )
  })
})

describe('浅色预设不因本次修复出现新的低对比度', () => {
  it('弹窗标题正文与模板卡片分类标签所在的组合不低于 4.5:1', () => {
    for (const preset of LIGHT_THEME_PRESETS) {
      for (const surface of [preset.shell.panel, preset.shell.elevated]) {
        expect(
          contrastOn(preset.shell.text, surface),
          `${preset.id} 主文字`,
        ).toBeGreaterThanOrEqual(TEXT_MIN)
        expect(
          contrastOn(preset.shell.muted, surface),
          `${preset.id} 次要文字`,
        ).toBeGreaterThanOrEqual(TEXT_MIN)
      }
    }
  })

  it('Mock 标题改随画布主题后，文字与画布底色不低于 4.5:1', () => {
    for (const preset of LIGHT_THEME_PRESETS) {
      expect(
        contrastOn(preset.canvas.textColor, preset.canvas.background),
        `${preset.id} 画布标题文字`,
      ).toBeGreaterThanOrEqual(TEXT_MIN)
    }
  })

  it('元素标签维持修复前基线（素纸暖墨预设为既有缺口，本次不改动浅色预设令牌）', () => {
    // 修复前实测：亮灰工业 4.69、纸墨排版 5.00、日系文具便利贴 12.59、素纸暖墨 3.82
    for (const preset of LIGHT_THEME_PRESETS) {
      expect(
        contrastOn(preset.shell.accent, preset.shell.accentSoft),
        `${preset.id} 元素标签`,
      ).toBeGreaterThanOrEqual(3.8)
    }
  })
})

it('八套主题的 AI 徽章与焦点、减弱动态效果、禁用态使用有效令牌', () => {
  const workbench = readFileSync(resolve(HERE, '../styles/workbench.css'), 'utf8')
  expect(BASE_CSS + workbench).not.toMatch(
    /--ac-(ai-color|hover|text-soft|surface-soft)|--text-muted|font-size:\s*11px/,
  )
  expect(THEMES_CSS).toContain('prefers-reduced-motion: reduce')
  expect(BASE_CSS).toContain('.clear-all-btn:hover:not(:disabled)')
  expect(workbench).toContain('var(--ac-ai) 58%')
  for (const { shell, id } of [...LIGHT_THEME_PRESETS, ...DARK_THEME_PRESETS]) {
    const [r, g, b] = parseColor(shell.aiColor)
    const text = blend([r, g, b, 0.58], parseColor(shell.text))
    for (const surface of [shell.panel, shell.panel2, shell.elevated]) {
      expect(
        contrast(text, blend(parseColor(shell.aiSoft), parseColor(surface))),
        id,
      ).toBeGreaterThanOrEqual(4.5)
    }
  }
})
