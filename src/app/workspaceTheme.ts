/** 工作区外观:默认浅色;深色 V2 外壳必须显式开启,不能把浅色画布强行包进深色。 */

export type WorkspaceTheme = 'light' | 'dark'

export const WORKSPACE_THEME_KEY = 'ac::canvas::workspace-theme::v1'

export function loadWorkspaceTheme(): WorkspaceTheme {
  try {
    return window.localStorage?.getItem(WORKSPACE_THEME_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function saveWorkspaceTheme(theme: WorkspaceTheme): void {
  try {
    window.localStorage?.setItem(WORKSPACE_THEME_KEY, theme)
  } catch {
    // 忽略存储异常
  }
}
