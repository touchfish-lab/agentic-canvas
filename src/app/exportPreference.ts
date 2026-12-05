/**
 * 导出偏好(issue #161 / 导出菜单「包含归因角标」开关)。
 *
 * 只保存一位开关,不涉及画布内容:导出的 SVG 与 PNG 默认不带「我 / AI」归因角标,
 * 用户主动打开后才保留。读到损坏值或存储不可用时回落到默认关闭,
 * 而不是让导出带着角标。与 `ambientPreference.ts` 同风格。
 */

export const EXPORT_INCLUDE_BADGE_KEY = 'ac::app::export-badge::v1'

type ExportPreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): ExportPreferenceStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/** 读取「包含归因角标」偏好;未设置、值损坏或存储不可用时均返回默认值 false。 */
export function loadExportIncludeBadge(
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    return storage.getItem(EXPORT_INCLUDE_BADGE_KEY) === 'true'
  } catch {
    return false
  }
}

/** 写入偏好;存储不可用时静默失败(开关本次仍然生效)。 */
export function saveExportIncludeBadge(
  enabled: boolean,
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(EXPORT_INCLUDE_BADGE_KEY, String(enabled))
    return true
  } catch {
    return false
  }
}
