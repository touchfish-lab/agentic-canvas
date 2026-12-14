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
  deleteRemoteEmptyDraft,
  deleteRemoteSession,
  fetchRemoteSessionsState,
  findDisposableRemoteSessionIds,
  isSubstantiveCanvasSession,
  reconcileSessionsOnStartup,
  shouldAutoHydrateRemoteSessions,
  syncRemoteSessionsState,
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
    const emptyUntitledNumbered = createCanvasSession(
      '未命名画布 2',
      createEmptyCanvasDocument({ id: 'd-empty-2', title: '未命名画布 2' }),
    )
    expect(isSubstantiveCanvasSession(emptyUntitledNumbered)).toBe(false)
    expect(
      findDisposableRemoteSessionIds({
        sessions: [remoteSession, emptyUntitledNumbered],
        activeId: remoteSession.id,
      }),
    ).toEqual([emptyUntitledNumbered.id])
    expect(
      reconcileSessionsOnStartup(
        { state: null },
        { sessions: [remoteSession, emptyUntitledNumbered], activeId: emptyUntitledNumbered.id },
      ),
    ).toEqual({
      kind: 'merge-remote',
      sessionsToAppend: [remoteSession],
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

    const conditionalDelete = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, deleted: false }), { status: 200 }),
      )
    expect(await deleteRemoteEmptyDraft('s-draft', conditionalDelete)).toBe(true)
    expect(conditionalDelete).toHaveBeenCalledWith(
      '/api/db/sessions/s-draft?ifEmptyDraft=1',
      expect.objectContaining({ method: 'DELETE' }),
    )
  })

  it('纯对话远端会话（hasAgentEvents=true）视为实质会话且不会被误删，未落盘草稿同步不覆盖远端 activeId', async () => {
    const chatOnly = {
      ...createCanvasSession('未命名画布', createEmptyCanvasDocument({ id: 'chat-1' })),
      id: 'chat-1',
      hasAgentEvents: true,
    }
    const pureEmpty = {
      ...createCanvasSession('未命名画布 2', createEmptyCanvasDocument({ id: 'empty-2' })),
      id: 'empty-2',
    }
    expect(isSubstantiveCanvasSession(chatOnly, null)).toBe(true)
    expect(
      findDisposableRemoteSessionIds({ sessions: [chatOnly, pureEmpty], activeId: 'chat-1' }),
    ).toEqual(['empty-2'])

    const action = reconcileSessionsOnStartup(
      { state: null },
      { sessions: [chatOnly, pureEmpty], activeId: 'chat-1' },
    )
    expect(action.kind).toBe('merge-remote')
    if (action.kind === 'merge-remote') {
      expect(action.sessionsToAppend.map((s) => s.id)).toEqual(['chat-1'])
    }

    // 当本地当前活跃画布是刚新建的空白草稿时，PUT merge 的 activeId 传空串，不覆盖远端原有活跃画布
    const putMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 200 }))
    const named = {
      ...createCanvasSession(
        '架构设计',
        createEmptyCanvasDocument({ id: 'named-1', title: '架构设计' }),
      ),
      id: 'named-1',
    }
    await syncRemoteSessionsState({ sessions: [named, pureEmpty], activeId: 'empty-2' }, putMock)
    const sentBody = JSON.parse(String(putMock.mock.calls[0]?.[1]?.body ?? '{}')) as {
      sessions: Array<{ id: string }>
      activeId: string
      merge: boolean
    }
    expect(sentBody.sessions.map((s) => s.id)).toEqual(['named-1'])
    expect(sentBody.activeId).toBe('')
    expect(sentBody.merge).toBe(true)
  })
})
