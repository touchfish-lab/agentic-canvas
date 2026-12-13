import { describe, expect, it, vi } from 'vitest'
import { AgentSession } from '../../agent/session/session'
import {
  copyRemoteAgentEvents,
  fetchRemoteAgentEvents,
  syncRemoteAgentEvents,
} from '../../agent/session/remote'
import { createEmptyCanvasDocument } from '../../shared/element'
import { createCanvasSession, type CanvasSessionState } from '../canvasSessions'
import {
  clearAllRemoteSessions,
  clearRemoteLlmCache,
  deleteRemoteSession,
  fetchDatabaseHealth,
  fetchRemoteSessionsState,
  isSubstantiveCanvasSession,
  purgeRemoteExpiredLlmCache,
  reconcileSessionsOnStartup,
  shouldAutoHydrateRemoteSessions,
  syncRemoteSessionsState,
  updateRemoteLlmCacheConfig,
} from '../remotePersistence'

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>()

  get length(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }

  removeItem(key: string): void {
    this.map.delete(key)
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

describe('remotePersistence 与 AgentSession 远程同步', () => {
  it('reconcileSessionsOnStartup 正确处理损坏告警、空本地恢复与本地实质画布迁移', () => {
    const remoteSession = createCanvasSession('远端画布', {
      ...createEmptyCanvasDocument({ id: 'd-remote', title: '远端画布' }),
      elements: {
        t1: {
          id: 't1',
          type: 'text',
          position: { x: 10, y: 20 },
          size: { width: 100, height: 30 },
          text: '节点',
          style: {},
        },
      },
    })
    const remoteState: CanvasSessionState = {
      sessions: [remoteSession],
      activeId: remoteSession.id,
    }

    // 1. 本地存在损坏告警时不覆盖
    expect(
      reconcileSessionsOnStartup({ state: null, warning: '本地画布数据损坏' }, remoteState),
    ).toEqual({ kind: 'none' })

    // 2. 本地为空且远端有数据时合并进侧栏
    expect(reconcileSessionsOnStartup({ state: null }, remoteState)).toEqual({
      kind: 'merge-remote',
      sessionsToAppend: [remoteSession],
    })

    // 3. 本地有实质性画布且远端尚未同步时推入服务端
    const localSession = createCanvasSession('本地项目', {
      ...createEmptyCanvasDocument({ id: 'd-local', title: '本地项目' }),
    })
    expect(isSubstantiveCanvasSession(localSession)).toBe(true)
    const blankNumbered = createCanvasSession('未命名画布 2', {
      ...createEmptyCanvasDocument({ id: 'd-blank-2', title: '未命名画布 2' }),
    })
    expect(isSubstantiveCanvasSession(blankNumbered)).toBe(false)

    // 4. 同一 ID 远端快照更新时间更晚时应返回 sessionsToUpdate
    const olderLocal = { ...remoteSession, title: '旧标题', updatedAt: 100 }
    const newerRemote = { ...remoteSession, title: '新标题', updatedAt: 500 }
    expect(
      reconcileSessionsOnStartup(
        { state: { sessions: [olderLocal], activeId: olderLocal.id } },
        { sessions: [newerRemote], activeId: newerRemote.id },
      ),
    ).toEqual({
      kind: 'merge-remote',
      sessionsToAppend: [],
      sessionsToUpdate: [newerRemote],
    })
    expect(
      reconcileSessionsOnStartup(
        { state: { sessions: [localSession], activeId: localSession.id } },
        { sessions: [], activeId: '' },
      ),
    ).toEqual({ kind: 'push-local' })
  })

  it('fetchRemoteSessionsState / syncRemoteSessionsState 在离线或异常时安全降级', async () => {
    const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('network down'))
    expect(await fetchRemoteSessionsState(failingFetch)).toBeNull()
    expect(await syncRemoteSessionsState({ sessions: [], activeId: '' }, failingFetch)).toBe(false)

    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ sessions: [], activeId: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(await fetchRemoteSessionsState(okFetch)).toEqual({ sessions: [], activeId: '' })
  })

  it('AgentSession 支持远端事件水合、flush 钩子与 clear 钩子', async () => {
    const storage = new MemoryStorage()
    const onFlush = vi.fn()
    const onClear = vi.fn()
    const session = new AgentSession('canvas-sync-1', storage)
    session.setPersistenceHooks({ onFlush, onClear })

    const restored = session.hydrateRemoteEvents([
      { id: 'e1', turnId: 't1', kind: 'user', at: 1000, text: '远端历史' },
      { id: 'e2', turnId: 't1', kind: 'assistant', at: 1001, text: '已恢复' },
    ])
    expect(restored).toBe(true)
    expect(session.events()).toHaveLength(2)

    // 已有事件时不得重复覆盖
    expect(
      session.hydrateRemoteEvents([
        { id: 'e3', turnId: 't2', kind: 'user', at: 2000, text: '覆盖尝试' },
      ]),
    ).toBe(false)

    session.append({ kind: 'user', turnId: 't2', text: '新提问' })
    session.flush()
    expect(onFlush).toHaveBeenCalledTimes(1)

    session.clear()
    expect(onClear).toHaveBeenCalledWith('canvas-sync-1')

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            canvasId: 'canvas-sync-1',
            events: [{ id: 'e1', turnId: 't1', kind: 'user', at: 1000, text: '远端历史' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    )
    const remoteEvents = await fetchRemoteAgentEvents('canvas-sync-1', fetchMock)
    expect(remoteEvents).toHaveLength(1)
    expect(await syncRemoteAgentEvents('canvas-sync-1', remoteEvents ?? [], fetchMock)).toBe(true)

    expect(await copyRemoteAgentEvents('canvas-sync-1', 'canvas-copy-1', fetchMock)).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/db/agent-sessions/canvas-copy-1',
      expect.objectContaining({ method: 'PUT' }),
    )
  })

  it('shouldAutoHydrateRemoteSessions 与 deleteRemoteSession 正确处理隔离开关和删除', async () => {
    expect(
      shouldAutoHydrateRemoteSessions({ sessions: [], activeId: '', autoHydrate: true }, ''),
    ).toBe(true)
    expect(
      shouldAutoHydrateRemoteSessions({ sessions: [], activeId: '', autoHydrate: false }, ''),
    ).toBe(false)
    expect(
      shouldAutoHydrateRemoteSessions(
        { sessions: [], activeId: '', autoHydrate: false },
        '?hydrateDb=1',
      ),
    ).toBe(true)

    const okDelete = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }))
    const notFoundDelete = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{}', { status: 404 }))
    const errDelete = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
    expect(await deleteRemoteSession('s-1', okDelete)).toBe(true)
    expect(await deleteRemoteSession('s-2', notFoundDelete)).toBe(true)
    expect(await deleteRemoteSession('s-3', errDelete)).toBe(false)
    expect(await clearAllRemoteSessions(okDelete)).toBe(true)

    const apiMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/api/db/health') {
        return new Response(
          JSON.stringify({
            ok: true,
            schemaVersion: 3,
            counts: {
              sessions: 2,
              transactions: 8,
              agentEvents: 12,
              llmCacheEntries: 3,
              llmCacheHits: 5,
            },
          }),
          { status: 200 },
        )
      }
      if (url === '/api/db/cache/config') {
        return new Response(
          JSON.stringify({
            ok: true,
            cache: {
              enabled: true,
              entryCount: 3,
              expiredCount: 0,
              maxEntries: 500,
              totalHits: 5,
              totalMisses: 2,
              hitRate: 5 / 7,
              totalBytes: 2048,
            },
          }),
          { status: 200 },
        )
      }
      if (url === '/api/db/cache/purge') {
        return new Response(JSON.stringify({ ok: true, purged: 1 }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, cleared: 3 }), { status: 200 })
    })
    expect((await fetchDatabaseHealth(apiMock))?.counts.sessions).toBe(2)
    expect((await updateRemoteLlmCacheConfig(true, apiMock))?.enabled).toBe(true)
    expect((await purgeRemoteExpiredLlmCache(apiMock))?.purged).toBe(1)
    expect((await clearRemoteLlmCache(apiMock))?.cleared).toBe(3)
  })
})
