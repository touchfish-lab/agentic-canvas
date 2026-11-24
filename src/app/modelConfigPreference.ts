/**
 * 工作台可持久化选项配置：思考强度、自定义模型覆盖、执行前预览开关、三态外观主题与用户昵称。
 */

import type { ThinkingEffort } from '../agent/runtime'
import {
  DEFAULT_DARK_PRESET,
  DEFAULT_LIGHT_PRESET,
  isDarkThemePresetId,
  isLightThemePresetId,
  type DarkThemePresetId,
  type LightThemePresetId,
} from './themePresets'
import { isWorkspaceTheme, loadWorkspaceTheme, type WorkspaceTheme } from './workspaceTheme'

export type WorkbenchTheme = WorkspaceTheme

export interface WorkbenchPreferences {
  readonly thinkingEffort: ThinkingEffort
  readonly customModel: string
  readonly dryRunPreview: boolean
  readonly theme: WorkbenchTheme
  readonly lightPreset: LightThemePresetId
  readonly darkPreset: DarkThemePresetId
  readonly userName: string
}

export const WORKBENCH_PREFS_KEY = 'ac::workbench::prefs::v1'

export const DEFAULT_WORKBENCH_PREFERENCES: WorkbenchPreferences = {
  thinkingEffort: 'off',
  customModel: '',
  dryRunPreview: false,
  theme: 'system',
  lightPreset: DEFAULT_LIGHT_PRESET,
  darkPreset: DEFAULT_DARK_PRESET,
  userName: '本地创作者',
}

function isThinkingEffort(value: unknown): value is ThinkingEffort {
  return value === 'off' || value === 'low' || value === 'medium' || value === 'high'
}

export function loadWorkbenchPreferences(): WorkbenchPreferences {
  const legacyTheme = loadWorkspaceTheme()
  const fallback: WorkbenchPreferences = {
    ...DEFAULT_WORKBENCH_PREFERENCES,
    theme: legacyTheme,
  }
  try {
    const raw = window.localStorage?.getItem(WORKBENCH_PREFS_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<WorkbenchPreferences> | null
    if (!parsed || typeof parsed !== 'object') return fallback
    return {
      thinkingEffort: isThinkingEffort(parsed.thinkingEffort)
        ? parsed.thinkingEffort
        : DEFAULT_WORKBENCH_PREFERENCES.thinkingEffort,
      customModel:
        typeof parsed.customModel === 'string'
          ? parsed.customModel.trim()
          : DEFAULT_WORKBENCH_PREFERENCES.customModel,
      dryRunPreview:
        typeof parsed.dryRunPreview === 'boolean'
          ? parsed.dryRunPreview
          : DEFAULT_WORKBENCH_PREFERENCES.dryRunPreview,
      theme: isWorkspaceTheme(parsed.theme) ? parsed.theme : legacyTheme,
      lightPreset: isLightThemePresetId(parsed.lightPreset)
        ? parsed.lightPreset
        : DEFAULT_WORKBENCH_PREFERENCES.lightPreset,
      darkPreset: isDarkThemePresetId(parsed.darkPreset)
        ? parsed.darkPreset
        : DEFAULT_WORKBENCH_PREFERENCES.darkPreset,
      userName:
        typeof parsed.userName === 'string' && parsed.userName.trim() !== ''
          ? parsed.userName.trim().slice(0, 32)
          : DEFAULT_WORKBENCH_PREFERENCES.userName,
    }
  } catch {
    return fallback
  }
}

export function saveWorkbenchPreferences(prefs: WorkbenchPreferences): void {
  try {
    window.localStorage?.setItem(WORKBENCH_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略浏览器存储异常
  }
}
