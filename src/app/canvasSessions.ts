/** 本地多画布会话:M1 只做单机切换,不涉及协同或服务端。 */

import { createEmptyCanvasDocument, type CanvasDocument } from '../shared/element'

export interface CanvasSession {
  readonly id: string
  readonly title: string
  readonly document: CanvasDocument
  readonly updatedAt: number
}

export interface CanvasSessionState {
  readonly sessions: readonly CanvasSession[]
  readonly activeId: string
}

export const CANVAS_SESSIONS_STORAGE_KEY = 'ac::canvas::sessions::v1'

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `canvas-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function createCanvasSession(
  title: string,
  document: CanvasDocument = createEmptyCanvasDocument(),
): CanvasSession {
  return { id: createId(), title, document, updatedAt: Date.now() }
}

export function loadCanvasSessions(): CanvasSessionState | null {
  try {
    const raw = window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CanvasSessionState>
    if (!Array.isArray(parsed.sessions) || typeof parsed.activeId !== 'string') return null
    const sessions = parsed.sessions.filter(
      (session): session is CanvasSession =>
        session !== null &&
        typeof session === 'object' &&
        typeof session.id === 'string' &&
        typeof session.title === 'string' &&
        typeof session.document === 'object' &&
        session.document !== null,
    )
    if (sessions.length === 0) return null
    return {
      sessions,
      activeId: sessions.some((session) => session.id === parsed.activeId)
        ? parsed.activeId
        : sessions[0]!.id,
    }
  } catch {
    return null
  }
}

export function saveCanvasSessions(state: CanvasSessionState): void {
  try {
    window.localStorage.setItem(CANVAS_SESSIONS_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // 本地存储失败不影响当前会话
  }
}
