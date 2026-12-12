/**
 * AgentSession 服务端 SQLite 同步适配器（`/api/db/agent-sessions/:canvasId`）。
 * 远程不可用或返回异常时静默降级，保障单机 localStorage 体验不受影响。
 */

import { filterValidSessionEvents } from './storage'
import type { AgentSessionEvent } from './types'

export async function fetchRemoteAgentEvents(
  canvasId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentSessionEvent[] | null> {
  if (canvasId.trim() === '') return null
  try {
    const response = await fetchImpl(`/api/db/agent-sessions/${encodeURIComponent(canvasId)}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as { events?: unknown }
    if (!Array.isArray(data.events)) return null
    return filterValidSessionEvents(data.events)
  } catch {
    return null
  }
}

export async function syncRemoteAgentEvents(
  canvasId: string,
  events: readonly AgentSessionEvent[],
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (canvasId.trim() === '') return false
  try {
    const response = await fetchImpl(`/api/db/agent-sessions/${encodeURIComponent(canvasId)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ events }),
    })
    return response.ok
  } catch {
    return false
  }
}

export async function clearRemoteAgentEvents(
  canvasId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (canvasId.trim() === '') return false
  try {
    const response = await fetchImpl(`/api/db/agent-sessions/${encodeURIComponent(canvasId)}`, {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    })
    return response.ok
  } catch {
    return false
  }
}

export async function copyRemoteAgentEvents(
  sourceCanvasId: string,
  targetCanvasId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (sourceCanvasId.trim() === '' || targetCanvasId.trim() === '') return false
  const events = await fetchRemoteAgentEvents(sourceCanvasId, fetchImpl)
  if (events === null || events.length === 0) return false
  return syncRemoteAgentEvents(targetCanvasId, events, fetchImpl)
}
