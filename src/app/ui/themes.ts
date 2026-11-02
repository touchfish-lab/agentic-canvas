/** 工作台主题:只改变强调色与背景光效,不改变布局与功能。 */

export type ThemeId = 'aurora' | 'sunset' | 'mono'

export interface ThemeOption {
  readonly id: ThemeId
  readonly label: string
  readonly color: string
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  { id: 'aurora', label: '极光', color: '#0f766e' },
  { id: 'sunset', label: '日落', color: '#c2410c' },
  { id: 'mono', label: '单色', color: '#475569' },
]

export const DEFAULT_THEME: ThemeId = 'aurora'

export function isThemeId(value: string | null): value is ThemeId {
  return THEME_OPTIONS.some((option) => option.id === value)
}
