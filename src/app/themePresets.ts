/**
 * 声明式 8 套耐看外观主题系统（4 浅 + 4 深）：
 * - 浅色默认：`swiss-daylight`（2A 素雅清墨）
 * - 深色默认：`linear-graphite`（2B 墨韵深灰）
 * - 与三态 `system | light | dark` 正交融合，同源驱动应用外壳 CSS 变量与画布 SVG 默认视觉。
 */

import type { CanvasVisualTheme } from '../canvas/renderer/theme'
import type { ResolvedTheme } from './workspaceTheme'

export type LightThemePresetId = 'swiss-daylight' | 'warm-paper' | 'editorial-ivory' | 'muji-sketch'

export type DarkThemePresetId =
  'linear-graphite' | 'warm-espresso' | 'obsidian-focus' | 'cyanotype-blueprint'

export type ThemePresetId = LightThemePresetId | DarkThemePresetId

export const DEFAULT_LIGHT_PRESET: LightThemePresetId = 'swiss-daylight'
export const DEFAULT_DARK_PRESET: DarkThemePresetId = 'linear-graphite'

export interface ThemePresetShellTokens {
  readonly bg: string
  readonly panel: string
  readonly panel2: string
  readonly elevated: string
  readonly line: string
  readonly lineStrong: string
  readonly text: string
  readonly muted: string
  readonly dim: string
  readonly accent: string
  readonly accentText: string
  readonly accentSoft: string
  readonly aiColor: string
  readonly aiSoft: string
  readonly fontBody: string
  readonly fontDisplay: string
  readonly fontMono: string
  readonly radiusShell: string
  readonly radiusSm: string
  readonly borderWidth: string
  readonly shadow: string
}

export interface ThemePreset {
  readonly id: ThemePresetId
  readonly code: string
  readonly name: string
  readonly enName: string
  readonly polarity: ResolvedTheme
  readonly description: string
  readonly swatchBg: string
  readonly swatchAccent: string
  readonly shell: ThemePresetShellTokens
  readonly canvas: CanvasVisualTheme
}

const FONT_SANS =
  "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'PingFang SC', 'HarmonyOS Sans', 'Noto Sans SC', 'Hiragino Sans GB', sans-serif"
const FONT_SERIF = "'Noto Serif SC', 'Georgia', 'Songti SC', 'Times New Roman', serif"
const FONT_MONO = "'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, monospace"

export const THEME_PRESETS: readonly ThemePreset[] = [
  // ============================================================================
  // 浅色系（4 套）
  // ============================================================================
  {
    id: 'swiss-daylight',
    code: '2A',
    name: '素雅清墨',
    enName: 'Serene Paper',
    polarity: 'light',
    description: '温润素纸底配黛青墨色与极简分隔线，默认浅色工作台',
    swatchBg: '#f7f6f2',
    swatchAccent: '#2d4a5e',
    shell: {
      bg: '#f7f6f2',
      panel: '#fcfcfa',
      panel2: '#f1efe9',
      elevated: '#ffffff',
      line: '#e7e4dc',
      lineStrong: '#d5d0c5',
      text: '#1c1b18',
      muted: '#5f5c54',
      dim: '#8e8a80',
      accent: '#2d4a5e',
      accentText: '#ffffff',
      accentSoft: '#edf2f5',
      aiColor: '#3a6b5c',
      aiSoft: '#ebf3f0',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SANS,
      fontMono: FONT_MONO,
      radiusShell: '14px',
      radiusSm: '10px',
      borderWidth: '1px',
      shadow: '0 12px 32px rgba(28, 27, 24, 0.07), 0 1px 3px rgba(28, 27, 24, 0.04)',
    },
    canvas: {
      background: '#ffffff',
      borderColor: '#e7e4dc',
      pattern: 'dots',
      patternColor: '#d9d5cc',
      textColor: '#1c1b18',
      connectorStroke: '#78756d',
      connectorLabelBg: 'rgba(255, 255, 255, 0.96)',
      connectorLabelBorder: '#dcd8ce',
      connectorLabelText: '#1c1b18',
      shapeDefaultFill: '#f1f4f7',
      shapeDefaultStroke: '#8fa3b3',
      shapeKindColors: {
        rectangle: { fill: '#f1f4f7', stroke: '#8fa3b3', color: '#1c1b18' },
        circle: { fill: '#e8f1f7', stroke: '#799eb8', color: '#1b3142' },
        diamond: { fill: '#f9f1de', stroke: '#cca968', color: '#453411' },
        triangle: { fill: '#e6f2ec', stroke: '#7aa996', color: '#18382d' },
        hexagon: { fill: '#eeeaf6', stroke: '#9f91bd', color: '#2f2444' },
        star: { fill: '#f9ebe3', stroke: '#c9967b', color: '#4c2715' },
      },
      shapeBorderRadius: 12,
      shapeShadow: 'drop-shadow(0 2px 6px rgba(28, 27, 24, 0.07))',
      highlightStroke: '#c48b3b',
      focusStroke: '#2d4a5e',
    },
  },
  {
    id: 'warm-paper',
    code: '1A',
    name: '素纸暖墨',
    enName: 'Warm Paper',
    polarity: 'light',
    description: '暖米白纸底配陶土砖红点缀与衬线标题，长时间写作不累眼',
    swatchBg: '#f8f6f1',
    swatchAccent: '#c4552d',
    shell: {
      bg: '#f8f6f1',
      panel: '#ffffff',
      panel2: '#f2efe8',
      elevated: '#fffefb',
      line: '#e6e1d6',
      lineStrong: '#cfc7b8',
      text: '#1f1e1c',
      muted: '#645e55',
      dim: '#938b7e',
      accent: '#c4552d',
      accentText: '#ffffff',
      accentSoft: '#f9eae4',
      aiColor: '#2f6f5e',
      aiSoft: '#e5f1ed',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SERIF,
      fontMono: FONT_MONO,
      radiusShell: '12px',
      radiusSm: '8px',
      borderWidth: '1px',
      shadow: '0 8px 24px rgba(45, 35, 20, 0.08)',
    },
    canvas: {
      background: '#fcfbf8',
      borderColor: '#e6e1d6',
      pattern: 'none',
      patternColor: '#d6cfc2',
      textColor: '#1f1e1c',
      connectorStroke: '#8f8575',
      connectorLabelBg: '#fcfbf8',
      connectorLabelBorder: '#cfc7b8',
      connectorLabelText: '#1f1e1c',
      shapeDefaultFill: '#f3ede2',
      shapeDefaultStroke: '#afa28c',
      shapeKindColors: {
        rectangle: { fill: '#f3ede2', stroke: '#afa28c', color: '#1f1e1c' },
        circle: { fill: '#f9eae4', stroke: '#dfa18a', color: '#5b2210' },
        diamond: { fill: '#faf2df', stroke: '#dec087', color: '#5c4314' },
        triangle: { fill: '#e9f2ee', stroke: '#9fc4b6', color: '#1b4337' },
        hexagon: { fill: '#f2efe8', stroke: '#c4bba9', color: '#2e2a24' },
        star: { fill: '#fef4e4', stroke: '#e6b873', color: '#613c0c' },
      },
      shapeBorderRadius: 10,
      shapeShadow: 'drop-shadow(0 3px 8px rgba(45, 35, 20, 0.06))',
      highlightStroke: '#c4552d',
      focusStroke: '#2f6f5e',
    },
  },
  {
    id: 'editorial-ivory',
    code: '4A',
    name: '纸墨排版',
    enName: 'Editorial Ivory',
    polarity: 'light',
    description: '象牙纸底、细黑分隔线与深朱砂红点缀，出版物画报级质感',
    swatchBg: '#faf8f4',
    swatchAccent: '#b8332a',
    shell: {
      bg: '#faf8f4',
      panel: '#ffffff',
      panel2: '#f2efe9',
      elevated: '#ffffff',
      line: '#ded8cc',
      lineStrong: '#1c1917',
      text: '#111111',
      muted: '#57534e',
      dim: '#8a8378',
      accent: '#b8332a',
      accentText: '#ffffff',
      accentSoft: '#f9e8e6',
      aiColor: '#111111',
      aiSoft: '#ece8df',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SERIF,
      fontMono: FONT_MONO,
      radiusShell: '4px',
      radiusSm: '3px',
      borderWidth: '1px',
      shadow: '0 6px 20px rgba(17, 17, 17, 0.08)',
    },
    canvas: {
      background: '#faf8f4',
      borderColor: '#ded8cc',
      pattern: 'lines',
      patternColor: 'rgba(17, 17, 17, 0.06)',
      textColor: '#111111',
      connectorStroke: '#1c1917',
      connectorLabelBg: '#faf8f4',
      connectorLabelBorder: '#1c1917',
      connectorLabelText: '#111111',
      shapeDefaultFill: '#ffffff',
      shapeDefaultStroke: '#1c1917',
      shapeKindColors: {
        rectangle: { fill: '#ffffff', stroke: '#1c1917', color: '#111111' },
        circle: { fill: '#f9e8e6', stroke: '#b8332a', color: '#5c1410' },
        diamond: { fill: '#f2efe9', stroke: '#44403c', color: '#111111' },
        triangle: { fill: '#ffffff', stroke: '#57534e', color: '#111111' },
        hexagon: { fill: '#f5f2eb', stroke: '#292524', color: '#111111' },
        star: { fill: '#fef2f2', stroke: '#b8332a', color: '#7f1d1d' },
      },
      shapeBorderRadius: 2,
      shapeShadow: 'none',
      highlightStroke: '#b8332a',
      focusStroke: '#111111',
    },
  },
  {
    id: 'muji-sketch',
    code: '6A',
    name: '日系文具便利贴',
    enName: 'Muji Sketchpad',
    polarity: 'light',
    description: '纸白点阵配炭笔描边与柔和淡彩便利贴色板，轻松脑暴氛围',
    swatchBg: '#fcfbf8',
    swatchAccent: '#d97706',
    shell: {
      bg: '#fcfbf8',
      panel: '#ffffff',
      panel2: '#f4f1ea',
      elevated: '#ffffff',
      line: '#e6e0d5',
      lineStrong: '#262626',
      text: '#262626',
      muted: '#5c5852',
      dim: '#8c867e',
      accent: '#262626',
      accentText: '#ffffff',
      accentSoft: '#edeae2',
      aiColor: '#d97706',
      aiSoft: '#fef3c7',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SANS,
      fontMono: FONT_MONO,
      radiusShell: '12px',
      radiusSm: '8px',
      borderWidth: '1px',
      shadow: '0 6px 18px rgba(38, 38, 38, 0.08)',
    },
    canvas: {
      background: '#fcfbf8',
      borderColor: '#e6e0d5',
      pattern: 'dots',
      patternColor: '#c9c2b6',
      textColor: '#262626',
      connectorStroke: '#525252',
      connectorLabelBg: '#ffffff',
      connectorLabelBorder: '#d6d0c4',
      connectorLabelText: '#262626',
      shapeDefaultFill: '#fef5d4',
      shapeDefaultStroke: '#d4b46a',
      shapeKindColors: {
        rectangle: { fill: '#fef5d4', stroke: '#d4b46a', color: '#262626' },
        circle: { fill: '#e3f2fd', stroke: '#8ab4d8', color: '#1e293b' },
        diamond: { fill: '#e4f5ec', stroke: '#7fc09d', color: '#1e2d24' },
        triangle: { fill: '#fde8e8', stroke: '#df9b9b', color: '#2d1e1e' },
        hexagon: { fill: '#f3e8ff', stroke: '#c09be8', color: '#2b1e3b' },
        star: { fill: '#fff3cd', stroke: '#e0a800', color: '#3b2e06' },
      },
      shapeBorderRadius: 8,
      shapeShadow: 'drop-shadow(0 2px 6px rgba(38, 38, 38, 0.08))',
      highlightStroke: '#d97706',
      focusStroke: '#262626',
    },
  },

  // ============================================================================
  // 深色系（4 套）
  // ============================================================================
  {
    id: 'linear-graphite',
    code: '2B',
    name: '墨韵深灰',
    enName: 'Graphite Ink',
    polarity: 'dark',
    description: '温润石墨暗底配浅墨字色与松青点缀，默认深色工作台',
    swatchBg: '#111215',
    swatchAccent: '#5ec2a0',
    shell: {
      bg: '#111215',
      panel: '#16181d',
      panel2: '#1e2128',
      elevated: '#252932',
      line: '#262a33',
      lineStrong: '#363b47',
      text: '#f0f1f4',
      muted: '#a1a7b3',
      dim: '#707785',
      accent: '#e8eaef',
      accentText: '#111215',
      accentSoft: 'rgba(232, 234, 239, 0.12)',
      aiColor: '#5ec2a0',
      aiSoft: 'rgba(94, 194, 160, 0.16)',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SANS,
      fontMono: FONT_MONO,
      radiusShell: '14px',
      radiusSm: '10px',
      borderWidth: '1px',
      shadow: '0 16px 40px rgba(0, 0, 0, 0.44)',
    },
    canvas: {
      background: '#15171c',
      borderColor: '#262a33',
      pattern: 'dots',
      patternColor: '#323744',
      textColor: '#f0f1f4',
      connectorStroke: '#8d96a6',
      connectorLabelBg: '#1e2128',
      connectorLabelBorder: '#363b47',
      connectorLabelText: '#f0f1f4',
      shapeDefaultFill: '#222630',
      shapeDefaultStroke: '#5a637a',
      shapeKindColors: {
        rectangle: { fill: '#222630', stroke: '#5a637a', color: '#f0f1f4' },
        circle: { fill: '#1a2430', stroke: '#5a82a8', color: '#e2edf7' },
        diamond: { fill: '#192923', stroke: '#579c84', color: '#def2eb' },
        triangle: { fill: '#2a241a', stroke: '#b38e54', color: '#f5ead6' },
        hexagon: { fill: '#231f2e', stroke: '#8678a8', color: '#eae6f5' },
        star: { fill: '#2a1f24', stroke: '#ad7284', color: '#f5e4ea' },
      },
      shapeBorderRadius: 11,
      shapeShadow: 'drop-shadow(0 4px 12px rgba(0, 0, 0, 0.3))',
      highlightStroke: '#d4a259',
      focusStroke: '#7ca8d6',
    },
  },
  {
    id: 'warm-espresso',
    code: '1C',
    name: '深夜书房',
    enName: 'Warm Espresso',
    polarity: 'dark',
    description: '深咖啡炭底配羊皮纸文字与克制琥珀金，夜用温和不刺眼',
    swatchBg: '#181614',
    swatchAccent: '#d4954a',
    shell: {
      bg: '#181614',
      panel: '#221f1c',
      panel2: '#2b2723',
      elevated: '#332e29',
      line: '#332e29',
      lineStrong: '#4a433b',
      text: '#ece6dc',
      muted: '#aba296',
      dim: '#787066',
      accent: '#d4954a',
      accentText: '#1a1612',
      accentSoft: 'rgba(212, 149, 74, 0.18)',
      aiColor: '#6ea88a',
      aiSoft: 'rgba(110, 168, 138, 0.2)',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SERIF,
      fontMono: FONT_MONO,
      radiusShell: '12px',
      radiusSm: '7px',
      borderWidth: '1px',
      shadow: '0 14px 36px rgba(0, 0, 0, 0.5)',
    },
    canvas: {
      background: '#1c1917',
      borderColor: '#332e29',
      pattern: 'dots',
      patternColor: '#4a433b',
      textColor: '#ece6dc',
      connectorStroke: '#9c9182',
      connectorLabelBg: '#2b2723',
      connectorLabelBorder: '#4a433b',
      connectorLabelText: '#ece6dc',
      shapeDefaultFill: '#2d2722',
      shapeDefaultStroke: '#75685a',
      shapeKindColors: {
        rectangle: { fill: '#2d2722', stroke: '#75685a', color: '#ece6dc' },
        circle: { fill: '#302519', stroke: '#d4954a', color: '#f7ead9' },
        diamond: { fill: '#1d2b24', stroke: '#6ea88a', color: '#dfeee6' },
        triangle: { fill: '#31211d', stroke: '#c96f55', color: '#f8e4de' },
        hexagon: { fill: '#27242a', stroke: '#9f94ab', color: '#ece6f2' },
        star: { fill: '#332919', stroke: '#e0b354', color: '#faf0d7' },
      },
      shapeBorderRadius: 10,
      shapeShadow: 'drop-shadow(0 4px 12px rgba(0, 0, 0, 0.36))',
      highlightStroke: '#d4954a',
      focusStroke: '#6ea88a',
    },
  },
  {
    id: 'obsidian-focus',
    code: '3C',
    name: '纯黑剧场',
    enName: 'Obsidian Focus',
    polarity: 'dark',
    description: '纯哑光暗底与深灰悬浮组件，零冗余彩光的极致沉浸创作空间',
    swatchBg: '#111111',
    swatchAccent: '#38bdf8',
    shell: {
      bg: '#111111',
      panel: '#1a1a1c',
      panel2: '#242428',
      elevated: '#2c2c30',
      line: '#2c2c2e',
      lineStrong: '#3e3e42',
      text: '#f5f5f7',
      muted: '#a1a1a6',
      dim: '#6e6e73',
      accent: '#f5f5f7',
      accentText: '#111111',
      accentSoft: 'rgba(245, 245, 247, 0.14)',
      aiColor: '#38bdf8',
      aiSoft: 'rgba(56, 189, 248, 0.18)',
      fontBody: FONT_SANS,
      fontDisplay: FONT_SANS,
      fontMono: FONT_MONO,
      radiusShell: '14px',
      radiusSm: '8px',
      borderWidth: '1px',
      shadow: '0 16px 40px rgba(0, 0, 0, 0.56)',
    },
    canvas: {
      background: '#131315',
      borderColor: '#2c2c2e',
      pattern: 'dots',
      patternColor: '#3a3a3e',
      textColor: '#f5f5f7',
      connectorStroke: '#8e8e93',
      connectorLabelBg: '#1c1c1e',
      connectorLabelBorder: '#3e3e42',
      connectorLabelText: '#f5f5f7',
      shapeDefaultFill: '#202024',
      shapeDefaultStroke: '#5a5a60',
      shapeKindColors: {
        rectangle: { fill: '#202024', stroke: '#5a5a60', color: '#f5f5f7' },
        circle: { fill: '#17232c', stroke: '#38bdf8', color: '#e0f2fe' },
        diamond: { fill: '#211f2b', stroke: '#a78bfa', color: '#ede9fe' },
        triangle: { fill: '#182620', stroke: '#34d399', color: '#d1fae5' },
        hexagon: { fill: '#282319', stroke: '#fbbf24', color: '#fef3c7' },
        star: { fill: '#2a1c21', stroke: '#fb7185', color: '#ffe4e6' },
      },
      shapeBorderRadius: 12,
      shapeShadow: 'drop-shadow(0 6px 16px rgba(0, 0, 0, 0.45))',
      highlightStroke: '#fbbf24',
      focusStroke: '#38bdf8',
    },
  },
  {
    id: 'cyanotype-blueprint',
    code: '5B',
    name: '经典青晒蓝图',
    enName: 'Cyanotype Blueprint',
    polarity: 'dark',
    description: '普鲁士工程蓝纸面、双层十字网格与纯白线框节点，技术感拉满',
    swatchBg: '#13294b',
    swatchAccent: '#f5c451',
    shell: {
      bg: '#0e203c',
      panel: '#13294b',
      panel2: '#1a355e',
      elevated: '#204173',
      line: 'rgba(255, 255, 255, 0.18)',
      lineStrong: 'rgba(255, 255, 255, 0.48)',
      text: '#f8fafc',
      muted: '#cbd5e1',
      dim: '#94a3b8',
      accent: '#f5c451',
      accentText: '#0e203c',
      accentSoft: 'rgba(245, 196, 81, 0.18)',
      aiColor: '#f5c451',
      aiSoft: 'rgba(245, 196, 81, 0.2)',
      fontBody: FONT_SANS,
      fontDisplay: FONT_MONO,
      fontMono: FONT_MONO,
      radiusShell: '4px',
      radiusSm: '3px',
      borderWidth: '1px',
      shadow: '0 10px 28px rgba(4, 12, 26, 0.45)',
    },
    canvas: {
      background: '#13294b',
      borderColor: 'rgba(255, 255, 255, 0.25)',
      pattern: 'cross',
      patternColor: 'rgba(255, 255, 255, 0.08)',
      patternStrongColor: 'rgba(255, 255, 255, 0.16)',
      textColor: '#f8fafc',
      connectorStroke: 'rgba(255, 255, 255, 0.78)',
      connectorLabelBg: '#13294b',
      connectorLabelBorder: 'rgba(255, 255, 255, 0.55)',
      connectorLabelText: '#f8fafc',
      shapeDefaultFill: 'transparent',
      shapeDefaultStroke: 'rgba(255, 255, 255, 0.85)',
      shapeKindColors: {
        rectangle: { fill: 'transparent', stroke: 'rgba(255, 255, 255, 0.85)', color: '#f8fafc' },
        circle: { fill: 'transparent', stroke: '#93c5fd', color: '#e0f2fe' },
        diamond: { fill: 'transparent', stroke: '#f5c451', color: '#fef9c3' },
        triangle: { fill: 'transparent', stroke: '#6ee7b7', color: '#d1fae5' },
        hexagon: { fill: 'transparent', stroke: '#c4b5fd', color: '#ede9fe' },
        star: { fill: 'transparent', stroke: '#f5c451', color: '#fef08a' },
      },
      wireframe: true,
      shapeBorderRadius: 2,
      shapeShadow: 'none',
      highlightStroke: '#f5c451',
      focusStroke: '#38bdf8',
    },
  },
]

export const LIGHT_THEME_PRESETS = THEME_PRESETS.filter(
  (preset) => preset.polarity === 'light',
) as readonly ThemePreset[]

export const DARK_THEME_PRESETS = THEME_PRESETS.filter(
  (preset) => preset.polarity === 'dark',
) as readonly ThemePreset[]

export function isLightThemePresetId(value: unknown): value is LightThemePresetId {
  return (
    value === 'swiss-daylight' ||
    value === 'warm-paper' ||
    value === 'editorial-ivory' ||
    value === 'muji-sketch'
  )
}

export function isDarkThemePresetId(value: unknown): value is DarkThemePresetId {
  return (
    value === 'linear-graphite' ||
    value === 'warm-espresso' ||
    value === 'obsidian-focus' ||
    value === 'cyanotype-blueprint'
  )
}

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return isLightThemePresetId(value) || isDarkThemePresetId(value)
}

export function getThemePreset(id: ThemePresetId): ThemePreset {
  return THEME_PRESETS.find((preset) => preset.id === id) ?? THEME_PRESETS[0]!
}

/** 根据有效亮暗极性与分别记忆的浅/深色预设，解析当前实际生效的主题配置 */
export function resolveActiveThemePreset(
  effectiveTheme: ResolvedTheme,
  lightPreset: LightThemePresetId = DEFAULT_LIGHT_PRESET,
  darkPreset: DarkThemePresetId = DEFAULT_DARK_PRESET,
): ThemePreset {
  const targetId = effectiveTheme === 'dark' ? darkPreset : lightPreset
  return getThemePreset(targetId)
}

/** 将主题预设的语义变量同步写入目标 DOM 元素（供根节点与应用壳层共享） */
export function applyThemePresetCssVars(element: HTMLElement, preset: ThemePreset): void {
  const { shell, canvas } = preset
  const entries: readonly [string, string][] = [
    ['--ac-bg', shell.bg],
    ['--ac-panel', shell.panel],
    ['--ac-panel-2', shell.panel2],
    ['--ac-elevated', shell.elevated],
    ['--ac-line', shell.line],
    ['--ac-line-strong', shell.lineStrong],
    ['--ac-text', shell.text],
    ['--ac-muted', shell.muted],
    ['--ac-dim', shell.dim],
    ['--ac-accent', shell.accent],
    ['--ac-accent-text', shell.accentText],
    ['--ac-accent-soft', shell.accentSoft],
    ['--accent', shell.accent],
    ['--accent-2', shell.aiColor],
    ['--accent-soft', shell.accentSoft],
    ['--ac-ai', shell.aiColor],
    ['--ac-ai-soft', shell.aiSoft],
    ['--ac-canvas-bg', canvas.background],
    ['--ac-canvas-border', canvas.borderColor],
    ['--ac-font-body', shell.fontBody],
    ['--ac-font-display', shell.fontDisplay],
    ['--ac-font-mono', shell.fontMono],
    ['--ac-radius', shell.radiusShell],
    ['--ac-radius-sm', shell.radiusSm],
    ['--ac-border-w', shell.borderWidth],
    ['--ac-shadow', shell.shadow],
    ['--shell-bg', shell.bg],
    ['--shell-panel', shell.panel],
    ['--shell-panel-2', shell.panel2],
    ['--shell-elevated', shell.elevated],
    ['--shell-line', shell.line],
    ['--shell-line-strong', shell.lineStrong],
    ['--shell-text', shell.text],
    ['--shell-muted', shell.muted],
    ['--shell-dim', shell.dim],
    ['--shell-accent', shell.accent],
    ['--shell-accent-2', shell.aiColor],
    ['--shell-accent-3', shell.aiColor],
    ['--canvas', canvas.background],
  ]
  for (const [key, value] of entries) {
    element.style.setProperty(key, value)
  }
}
