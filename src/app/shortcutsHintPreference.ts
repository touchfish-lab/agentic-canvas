/**
 * 快捷键首次提示的本地偏好(issue #157)。
 *
 * 只保存「是否已经看过指向帮助入口的一次性轻提示」这一位,不涉及画布内容:
 * 读到损坏值或存储不可用时按「还没看过」处理,宁可多提示一次,也不让用户错过帮助入口。
 * 与 `ambientPreference.ts` 同风格。
 */

export const SHORTCUTS_HINT_SEEN_KEY = 'ac::app::shortcuts-hint::v1'

type HintStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): HintStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/** 读取一次性提示是否已经看过(被关闭或自动消失过);未设置或值损坏时返回 false。 */
export function loadShortcutsHintSeen(
  storage: HintStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    return storage.getItem(SHORTCUTS_HINT_SEEN_KEY) === 'true'
  } catch {
    return false
  }
}

/** 记下一次性提示已经看过;存储不可用时静默失败(本次会话内仍然不再出现)。 */
export function saveShortcutsHintSeen(
  storage: HintStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(SHORTCUTS_HINT_SEEN_KEY, 'true')
    return true
  } catch {
    return false
  }
}
