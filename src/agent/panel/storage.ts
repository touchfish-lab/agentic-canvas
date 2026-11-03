/** Agent 对话/执行记录的本地快照键:仅用于 M1 刷新恢复,不承担协作同步。 */
export const AGENT_THREAD_STORAGE_KEY = 'ac::agent::thread::v1'

export const DEFAULT_CANVAS_ID = 'default'
const THREAD_PREFIX = 'ac::agent::thread::v1::'

/** 默认画布沿用 M1 单键,真实画布使用 per-canvas 键。 */
export function threadStorageKey(canvasId: string): string {
  return canvasId === DEFAULT_CANVAS_ID ? AGENT_THREAD_STORAGE_KEY : `${THREAD_PREFIX}${canvasId}`
}
