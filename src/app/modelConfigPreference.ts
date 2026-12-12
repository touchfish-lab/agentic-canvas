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
  readonly extraModelsByProvider: Readonly<Record<string, readonly string[]>>
  readonly dryRunPreview: boolean
  readonly theme: WorkbenchTheme
  readonly lightPreset: LightThemePresetId
  readonly darkPreset: DarkThemePresetId
  readonly userName: string
}

export const WORKBENCH_PREFS_KEY = 'ac::workbench::prefs::v1'

export const DEFAULT_WORKBENCH_PREFERENCES: WorkbenchPreferences = {
  thinkingEffort: 'none',
  customModel: '',
  extraModelsByProvider: {},
  dryRunPreview: false,
  theme: 'system',
  lightPreset: DEFAULT_LIGHT_PRESET,
  darkPreset: DEFAULT_DARK_PRESET,
  userName: '本地创作者',
}

export function buildProviderModelScopeKey(presetOrLabel: string, baseURL?: string): string {
  const normalizedPreset = presetOrLabel.trim().toLowerCase()
  const normalizedUrl = (baseURL ?? '').trim().replace(/\/+$/, '').toLowerCase()
  return `${normalizedPreset}::${normalizedUrl}`
}

export function sanitizeModelList(values: unknown): readonly string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of values) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function parseExtraModelsByProvider(value: unknown): Readonly<Record<string, readonly string[]>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, readonly string[]> = {}
  for (const [key, rawList] of Object.entries(value as Record<string, unknown>)) {
    const trimmedKey = key.trim()
    if (trimmedKey === '') continue
    const cleaned = sanitizeModelList(rawList)
    if (cleaned.length > 0) {
      out[trimmedKey] = cleaned
    }
  }
  return out
}

function normalizeThinkingEffort(value: unknown): ThinkingEffort | null {
  if (value === 'none' || value === 'low' || value === 'high' || value === 'max') {
    return value
  }
  if (value === 'off') return 'none'
  if (value === 'medium') return 'high'
  return null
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
      thinkingEffort:
        normalizeThinkingEffort(parsed.thinkingEffort) ??
        DEFAULT_WORKBENCH_PREFERENCES.thinkingEffort,
      customModel:
        typeof parsed.customModel === 'string'
          ? parsed.customModel.trim()
          : DEFAULT_WORKBENCH_PREFERENCES.customModel,
      extraModelsByProvider: parseExtraModelsByProvider(parsed.extraModelsByProvider),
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
