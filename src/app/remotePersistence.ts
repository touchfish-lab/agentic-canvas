/**
 * 前端画布会话与归因事务的服务端 SQLite 同步适配器（`/api/db/sessions`）。
 *
 * 原则：
 * - 浏览器 `localStorage` 仍作为首屏同步缓存与离线降级路径；
 * - 启动时与服务端 SQLite 对账，不破坏已有损坏数据告警与预置种子；
 * - 后端不可用时静默降级，不阻塞画布交互。
 */

import {
  isDefaultUntitledTitle,
  isDisposableEmptySession,
  isRecoverableDocument,
  type CanvasSession,
  type CanvasSessionState,
  type CanvasSessionsLoadResult,
} from './canvasSessions'

export function isSubstantiveCanvasSession(session: CanvasSession): boolean {
  return (
    Object.keys(session.document.elements).length > 0 ||
    (session.transactions?.length ?? 0) > 0 ||
    (session.title.trim() !== '' && !isDefaultUntitledTitle(session.title))
  )
}

/** 找出远端 SQLite 会话列表中所有可安全清理的空白未命名草稿 ID */
export function findDisposableRemoteSessionIds(
  remoteState: CanvasSessionState | null,
): readonly string[] {
  if (remoteState === null) return []
  return remoteState.sessions
    .filter((session) => !isSubstantiveCanvasSession(session))
    .map((session) => session.id)
}

export interface RemoteSessionsState extends CanvasSessionState {
  readonly autoHydrate?: boolean
}

export async function fetchRemoteSessionsState(
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteSessionsState | null> {
  try {
    const response = await fetchImpl('/api/db/sessions', {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      sessions?: unknown
      activeId?: unknown
      autoHydrate?: unknown
    }
    if (!data || !Array.isArray(data.sessions)) return null
    const sessions = data.sessions.filter(
      (item): item is CanvasSession =>
        item !== null &&
        typeof item === 'object' &&
        typeof (item as Partial<CanvasSession>).id === 'string' &&
        typeof (item as Partial<CanvasSession>).title === 'string' &&
        typeof (item as Partial<CanvasSession>).updatedAt === 'number' &&
        isRecoverableDocument((item as Partial<CanvasSession>).document),
    )
    const activeId =
      typeof data.activeId === 'string' && sessions.some((s) => s.id === data.activeId)
        ? data.activeId
        : (sessions[0]?.id ?? '')
    return {
      sessions,
      activeId,
      ...(typeof data.autoHydrate === 'boolean' ? { autoHydrate: data.autoHydrate } : {}),
    }
  } catch {
    return null
  }
}

export async function deleteRemoteSession(
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (sessionId.trim() === '') return false
  try {
    const response = await fetchImpl(`/api/db/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    })
    return response.ok || response.status === 404
  } catch {
    return false
  }
}

export function shouldAutoHydrateRemoteSessions(
  remoteState: RemoteSessionsState | null,
  search: string = typeof window !== 'undefined' ? window.location.search : '',
): boolean {
  if (remoteState === null) return false
  if (remoteState.autoHydrate !== false) return true
  try {
    return new URLSearchParams(search).get('hydrateDb') === '1'
  } catch {
    return false
  }
}

export async function syncRemoteSessionsState(
  state: CanvasSessionState,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const substantive = state.sessions.filter((session) => !isDisposableEmptySession(session))
  if (state.sessions.length > 0 && substantive.length === 0) return true
  const activeId = substantive.some((session) => session.id === state.activeId)
    ? state.activeId
    : (substantive[0]?.id ?? '')
  try {
    const response = await fetchImpl('/api/db/sessions', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sessions: substantive, activeId, merge: true }),
    })
    return response.ok
  } catch {
    return false
  }
}

export type StartupSessionReconciliation =
  | { readonly kind: 'none' }
  | { readonly kind: 'push-local' }
  | { readonly kind: 'merge-remote'; readonly sessionsToAppend: readonly CanvasSession[] }

/**
 * 启动期本地 `localStorage` 与服务端 SQLite 会话状态对账：
 * - 若本地存在解析/结构损坏告警，保留本地兜底展示；
 * - 若本地已有实质性画布数据且服务端缺失，将其迁移推入 SQLite；
 * - 若服务端存在本地没有的历史画布（如清缓存/跨端口打开），合并进左侧画布列表以便直接点击恢复。
 */
export function reconcileSessionsOnStartup(
  localResult: CanvasSessionsLoadResult,
  remoteState: CanvasSessionState | null,
): StartupSessionReconciliation {
  if (localResult.warning !== undefined) {
    return { kind: 'none' }
  }
  if (remoteState === null) {
    return { kind: 'none' }
  }

  const remoteSubstantive = remoteState.sessions.filter(isSubstantiveCanvasSession)
  const remoteIds = new Set(remoteSubstantive.map((s) => s.id))
  if (localResult.state === null) {
    return remoteSubstantive.length > 0
      ? { kind: 'merge-remote', sessionsToAppend: remoteSubstantive }
      : { kind: 'none' }
  }

  const localIds = new Set(localResult.state.sessions.map((s) => s.id))
  const missingLocally = remoteSubstantive.filter((s) => !localIds.has(s.id))
  if (missingLocally.length > 0) {
    return { kind: 'merge-remote', sessionsToAppend: missingLocally }
  }

  const needsPush = localResult.state.sessions.some(
    (s) => isSubstantiveCanvasSession(s) && !remoteIds.has(s.id),
  )
  return needsPush ? { kind: 'push-local' } : { kind: 'none' }
}
