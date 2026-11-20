/**
 * 全站三态外观主题工具：支持 浅色(light) / 深色(dark) / 跟随系统(system)，
 * 落地页与画布工作台共用同一解析结果，消除视图切换时的明暗闪烁。
 */

export type WorkspaceTheme = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export const WORKSPACE_THEME_KEY = 'ac::canvas::workspace-theme::v1'

export function isWorkspaceTheme(value: unknown): value is WorkspaceTheme {
  return value === 'system' || value === 'light' || value === 'dark'
}

/** 读取当前系统外观偏好（兼容 jsdom/SSR 无 matchMedia 环境，默认回退浅色） */
export function readSystemPrefersDark(): boolean {
  try {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true
  } catch {
    return false
  }
}

/** 将三态主题偏好解析为实际生效的 light 或 dark 主题 */
export function resolveEffectiveTheme(
  theme: WorkspaceTheme,
  prefersDark: boolean = readSystemPrefersDark(),
): ResolvedTheme {
  if (theme === 'light' || theme === 'dark') return theme
  return prefersDark ? 'dark' : 'light'
}

export function loadWorkspaceTheme(): WorkspaceTheme {
  try {
    const raw = window.localStorage?.getItem(WORKSPACE_THEME_KEY)
    return isWorkspaceTheme(raw) ? raw : 'system'
  } catch {
    return 'system'
  }
}

export function saveWorkspaceTheme(theme: WorkspaceTheme): void {
  try {
    window.localStorage?.setItem(WORKSPACE_THEME_KEY, theme)
  } catch {
    // 忽略存储异常
  }
}
