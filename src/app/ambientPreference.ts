/**
 * 工作台外观偏好(issue #57 / 设置抽屉「环境光效」)。
 *
 * 只保存一位开关,不涉及画布内容:读到损坏值或存储不可用时回落到默认开启,
 * 而不是让工作台白屏。与 `modePreference.ts` 同风格。
 */

export const AMBIENT_ENABLED_KEY = 'ac::app::ambient::v1'

type AmbientStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): AmbientStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/** 读取环境光效偏好;未设置或值损坏时返回默认值 true。 */
export function loadAmbientEnabled(
  storage: AmbientStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return true
  try {
    const raw = storage.getItem(AMBIENT_ENABLED_KEY)
    if (raw === null) return true
    if (raw === 'true') return true
    if (raw === 'false') return false
    return true
  } catch {
    return true
  }
}

/** 写入偏好;存储不可用时静默失败(开关本次仍然生效)。 */
export function saveAmbientEnabled(
  enabled: boolean,
  storage: AmbientStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(AMBIENT_ENABLED_KEY, String(enabled))
    return true
  } catch {
    return false
  }
}
