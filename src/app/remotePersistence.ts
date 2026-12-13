/**
 * 前端画布会话、数据库健康诊断与推理缓存的服务端 SQLite 同步适配器（`/api/db/*`）。
 *
 * 原则：
 * - 浏览器 `localStorage` 作为首屏同步缓存与离线降级路径；
 * - 启动时与服务端 SQLite 对账，支持无本地缓存冷启动恢复与跨端较新版本同步；
 * - 后端不可用时静默降级，不阻塞画布交互。
 */

import {
  isDefaultUntitledTitle,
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

export interface RemoteSessionsState extends CanvasSessionState {
  readonly autoHydrate?: boolean
}

export interface RemoteSqliteEngineDiagnostics {
  readonly storageMode: 'disk' | 'memory'
  readonly displayPath: string
  readonly journalMode: string
  readonly foreignKeys: boolean
  readonly pageSizeBytes: number
  readonly pageCount: number
  readonly fileSizeBytes: number | null
}

export interface RemoteDatabaseCacheSummary {
  readonly enabled: boolean
  readonly entryCount: number
  readonly expiredCount: number
  readonly maxEntries: number
  readonly totalHits: number
  readonly totalMisses: number
  readonly hitRate: number | null
  readonly totalBytes: number
}

export interface RemoteSessionDiagnosticItem {
  readonly id: string
  readonly title: string
  readonly isActive: boolean
  readonly elementCount: number
  readonly transactionCount: number
  readonly agentEventCount: number
  readonly updatedAt: number
}

export interface RemoteDatabaseHealthSummary {
  readonly ok: true
  readonly schemaVersion: number
  readonly counts: {
    readonly sessions: number
    readonly transactions: number
    readonly agentEvents: number
    readonly llmCacheEntries: number
    readonly llmCacheHits: number
  }
  readonly engine?: RemoteSqliteEngineDiagnostics
  readonly cache?: RemoteDatabaseCacheSummary
  readonly sessionSummaries?: readonly RemoteSessionDiagnosticItem[]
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

export async function clearAllRemoteSessions(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl('/api/db/sessions', {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    })
    return response.ok
  } catch {
    return false
  }
}

export async function fetchDatabaseHealth(
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteDatabaseHealthSummary | null> {
  try {
    const response = await fetchImpl('/api/db/health', {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as Partial<RemoteDatabaseHealthSummary>
    if (!data || data.ok !== true || !data.counts) return null
    return data as RemoteDatabaseHealthSummary
  } catch {
    return null
  }
}

export async function updateRemoteLlmCacheConfig(
  enabled: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteDatabaseCacheSummary | null> {
  try {
    const response = await fetchImpl('/api/db/cache/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ enabled }),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { cache?: RemoteDatabaseCacheSummary }
    return data.cache ?? null
  } catch {
    return null
  }
}

export async function purgeRemoteExpiredLlmCache(
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly purged: number; readonly cache?: RemoteDatabaseCacheSummary } | null> {
  try {
    const response = await fetchImpl('/api/db/cache/purge', {
      method: 'POST',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as {
      purged?: unknown
      cache?: RemoteDatabaseCacheSummary
    }
    if (typeof data.purged !== 'number') return null
    return { purged: data.purged, ...(data.cache ? { cache: data.cache } : {}) }
  } catch {
    return null
  }
}

export async function clearRemoteLlmCache(
  fetchImpl: typeof fetch = fetch,
): Promise<{ readonly cleared: number } | null> {
  try {
    const response = await fetchImpl('/api/db/cache', {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const data = (await response.json()) as { cleared?: unknown }
    return typeof data.cleared === 'number' ? { cleared: data.cleared } : null
  } catch {
    return null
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
  try {
    const response = await fetchImpl('/api/db/sessions', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...state, merge: true }),
    })
    return response.ok
  } catch {
    return false
  }
}

export type StartupSessionReconciliation =
  | { readonly kind: 'none' }
  | { readonly kind: 'push-local' }
  | {
      readonly kind: 'merge-remote'
      readonly sessionsToAppend: readonly CanvasSession[]
      readonly sessionsToUpdate?: readonly CanvasSession[]
    }

/**
 * 启动期本地 `localStorage` 与服务端 SQLite 会话状态对账：
 * - 若本地存在解析/结构损坏告警，保留本地兜底展示；
 * - 若本地为空且远端有历史画布（如清缓存/无痕窗口打开），恢复远端画布集合；
 * - 若远端存在本地缺失画布或同 ID 更新时间戳更晚的画布，合并/刷新至前端；
 * - 若本地已有实质性画布数据且服务端缺失，将其迁移推入 SQLite。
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

  const remoteIds = new Set(remoteState.sessions.map((s) => s.id))
  if (localResult.state === null) {
    return remoteState.sessions.length > 0
      ? { kind: 'merge-remote', sessionsToAppend: remoteState.sessions }
      : { kind: 'none' }
  }

  const localById = new Map(localResult.state.sessions.map((s) => [s.id, s]))
  const missingLocally = remoteState.sessions.filter((s) => !localById.has(s.id))
  const newerRemotely = remoteState.sessions.filter((remoteSession) => {
    const localSession = localById.get(remoteSession.id)
    return localSession !== undefined && remoteSession.updatedAt > localSession.updatedAt
  })

  if (missingLocally.length > 0 || newerRemotely.length > 0) {
    return {
      kind: 'merge-remote',
      sessionsToAppend: missingLocally,
      ...(newerRemotely.length > 0 ? { sessionsToUpdate: newerRemotely } : {}),
    }
  }

  const needsPush = localResult.state.sessions.some(
    (s) => isSubstantiveCanvasSession(s) && !remoteIds.has(s.id),
  )
  return needsPush ? { kind: 'push-local' } : { kind: 'none' }
}
