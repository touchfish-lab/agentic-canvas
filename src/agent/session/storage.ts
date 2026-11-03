/** AgentSession 的 localStorage 持久化:按 canvasId 分键,只保存一条 append-only 日志。 */

import type { AgentSessionEvent } from './types'

export const AGENT_SESSION_STORAGE_PREFIX = 'ac::agent::session::v1::'
const MAX_EVENTS = 1000

export function agentSessionStorageKey(canvasId: string): string {
  return `${AGENT_SESSION_STORAGE_PREFIX}${canvasId}`
}

function isEvent(value: unknown): value is AgentSessionEvent {
  if (value === null || typeof value !== 'object') return false
  const event = value as Record<string, unknown>
  return (
    typeof event.id === 'string' &&
    typeof event.turnId === 'string' &&
    typeof event.kind === 'string' &&
    typeof event.at === 'number'
  )
}

export function loadSessionEvents(canvasId: string, storage: Storage): AgentSessionEvent[] {
  try {
    const raw = storage.getItem(agentSessionStorageKey(canvasId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isEvent).slice(-MAX_EVENTS)
  } catch {
    return []
  }
}

export function saveSessionEvents(
  canvasId: string,
  events: readonly AgentSessionEvent[],
  storage: Storage,
): void {
  try {
    storage.setItem(agentSessionStorageKey(canvasId), JSON.stringify(events.slice(-MAX_EVENTS)))
  } catch {
    // 存储失败不影响当前 turn
  }
}

export function clearSessionEvents(canvasId: string, storage: Storage): void {
  try {
    storage.removeItem(agentSessionStorageKey(canvasId))
  } catch {
    // 忽略
  }
}
