/**
 * 「对话与审计」抽屉的展开偏好(issue #191)。
 *
 * 抽屉默认收起,用户展开 / 收起后记住选择,刷新后保持。只保存一位开关:
 * 读到损坏值或存储不可用时回落到默认收起,而不是让工作台白屏。与 `ambientPreference.ts` 同风格。
 * 键名带 `ac::` 前缀,「清空所有画布」会一并清掉。
 */

export const DRAWER_OPEN_KEY = 'ac::workbench::drawer-open::v1'

type DrawerStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): DrawerStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/** 读取抽屉是否展开;未设置或值损坏时返回默认值 false(收起)。 */
export function loadDrawerOpen(storage: DrawerStorage | undefined = defaultStorage()): boolean {
  if (storage === undefined) return false
  try {
    return storage.getItem(DRAWER_OPEN_KEY) === 'true'
  } catch {
    return false
  }
}

/** 写入抽屉展开偏好;存储不可用时静默失败(本次开合仍然生效)。 */
export function saveDrawerOpen(
  open: boolean,
  storage: DrawerStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(DRAWER_OPEN_KEY, String(open))
    return true
  } catch {
    return false
  }
}
