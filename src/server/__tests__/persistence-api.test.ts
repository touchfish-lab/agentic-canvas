import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEmptyCanvasDocument } from '../../shared/element.js'
import { createHlc } from '../../shared/transaction.js'
import { PersistenceService } from '../db/persistence-service.js'
import { PersistenceApiController, handlePersistenceApi } from '../persistence-api.js'

describe('PersistenceService 与 /api/db/* 处理器', () => {
  let service: PersistenceService

  beforeEach(() => {
    service = new PersistenceService({ dbPath: ':memory:' })
  })

  afterEach(() => {
    service.close()
  })

  it('自动同步不会删除未加载的画布或以旧快照覆盖新文档', () => {
    const session = {
      id: 'a',
      title: '新',
      document: createEmptyCanvasDocument({ id: 'a', title: '新' }),
      updatedAt: 30,
    }
    service.saveSessionsState({ sessions: [session, { ...session, id: 'b' }], activeId: 'b' })
    const result = service.saveSessionsState({
      merge: true,
      sessions: [{ ...session, title: '旧', updatedAt: 10 }],
      activeId: 'a',
    })
    expect(result.sessions).toHaveLength(2)
    expect(result.sessions.find((s) => s.id === 'a')?.title).toBe('新')
    expect(result.activeId).toBe('a')
  })

  it('支持多画布会话保存、查询、单画布更新与级联删除', async () => {
    const doc1 = createEmptyCanvasDocument({ id: 'doc-1', title: '画布一' })
    const doc2 = createEmptyCanvasDocument({ id: 'doc-2', title: '画布二' })
    const tx = {
      id: 'tx-1',
      origin: 'user' as const,
      actorId: 'u-1',
      episode: 'ep-1',
      hlc: createHlc(1000, 0),
      operations: [],
    }

    const saveRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          activeId: 's2',
          sessions: [
            { id: 's1', title: '画布一', document: doc1, transactions: [tx], updatedAt: 100 },
            { id: 's2', title: '画布二', document: doc2, transactions: [], updatedAt: 200 },
          ],
        }),
      }),
      service,
    )
    expect(saveRes.status).toBe(200)
    const savedState = (await saveRes.json()) as {
      activeId: string
      sessions: Array<{ id: string; transactions: unknown[] }>
    }
    expect(savedState.activeId).toBe('s2')
    expect(savedState.sessions).toHaveLength(2)

    const getRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions'),
      service,
    )
    expect(getRes.status).toBe(200)
    const loaded = (await getRes.json()) as typeof savedState
    expect(loaded.sessions.find((s) => s.id === 's1')?.transactions).toHaveLength(1)

    // 给 s1 保存 Agent 事件，然后删除 s1 验证级联清理
    const putAgentRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/agent-sessions/s1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [{ id: 'e1', turnId: 't1', kind: 'user', at: 500, text: 'hello' }],
        }),
      }),
      service,
    )
    expect(putAgentRes.status).toBe(200)

    const delRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions/s1', { method: 'DELETE' }),
      service,
    )
    expect(delRes.status).toBe(200)

    const healthRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/health'),
      service,
    )
    const health = (await healthRes.json()) as {
      ok: boolean
      counts: { sessions: number; transactions: number; agentEvents: number }
    }
    expect(health.ok).toBe(true)
    expect(health.counts).toMatchObject({ sessions: 1, transactions: 0, agentEvents: 0 })
  })

  it('拒绝悬空连线、非法文档及损坏 JSON，并返回 400 且不污染数据库', async () => {
    const validDoc = createEmptyCanvasDocument({ id: 'doc-ok', title: '正常画布' })
    await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions/ok-1?active=1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'ok-1',
          title: '正常画布',
          document: validDoc,
          transactions: [],
        }),
      }),
      service,
    )

    const brokenDoc = {
      ...validDoc,
      elements: {
        conn1: {
          id: 'conn1',
          type: 'connector',
          fromId: 'missing-node',
          toId: 'missing-node-2',
          position: { x: 0, y: 0 },
          size: { width: 10, height: 10 },
          style: {},
        },
      },
    }
    const badDocRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions/bad-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'bad-1',
          title: '非法画布',
          document: brokenDoc,
        }),
      }),
      service,
    )
    expect(badDocRes.status).toBe(400)
    const badJson = (await badDocRes.json()) as { error: string }
    expect(badJson.error).toContain('不存在')

    const malformedRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json',
      }),
      service,
    )
    expect(malformedRes.status).toBe(400)

    const state = service.loadSessionsState()
    expect(state.sessions).toHaveLength(1)
    expect(state.sessions[0]?.id).toBe('ok-1')
  })

  it('支持先写入 Agent 事件并自动补建占位画布，及缓存统计/清空接口', async () => {
    const putEvents = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/agent-sessions/canvas-fresh', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [{ id: 'ev-1', turnId: 'turn-1', kind: 'user', at: 1000, text: '画个架构图' }],
        }),
      }),
      service,
    )
    expect(putEvents.status).toBe(200)

    const getEvents = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/agent-sessions/canvas-fresh'),
      service,
    )
    expect(getEvents.status).toBe(200)
    const body = (await getEvents.json()) as { events: Array<{ id: string }> }
    expect(body.events.map((e) => e.id)).toEqual(['ev-1'])

    service.getLlmCacheRepository().setEntry({
      cacheKey: 'ck-1',
      provider: 'openai-compatible',
      model: 'deepseek/deepseek-flash',
      requestHash: 'rh-1',
      responseJson: '{}',
    })
    const statsRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/cache/stats'),
      service,
    )
    expect(await statsRes.json()).toEqual({ entryCount: 1, totalHits: 0 })

    const clearRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/cache', { method: 'DELETE' }),
      service,
    )
    expect(await clearRes.json()).toEqual({ ok: true, cleared: 1 })
  })

  it('GET /api/db/sessions 透传 autoHydrate 隔离开关', async () => {
    const defaultRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions'),
      service,
    )
    expect(((await defaultRes.json()) as { autoHydrate: boolean }).autoHydrate).toBe(true)

    const disabledRes = await handlePersistenceApi(
      new Request('http://127.0.0.1/api/db/sessions'),
      service,
      { autoHydrate: false },
    )
    expect(((await disabledRes.json()) as { autoHydrate: boolean }).autoHydrate).toBe(false)
  })

  it('PersistenceApiController 支持运行时缓存热开关、过期缓存清理、健康明细与全量清空会话', async () => {
    const controller = new PersistenceApiController(service)

    const toggleRes = await controller.handle(
      new Request('http://127.0.0.1/api/db/cache/config', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      }),
    )
    expect(toggleRes.status).toBe(200)
    expect(service.isLlmCacheEnabled()).toBe(true)

    service.getLlmCacheRepository().setEntry({
      cacheKey: 'ck-exp',
      provider: 'openai-compatible',
      model: 'deepseek-chat',
      requestHash: 'rh-exp',
      responseJson: '{"expired":true}',
      createdAt: 100,
      expiresAt: 200,
    })
    service.recordLlmCacheRequest(false)
    service.recordLlmCacheRequest(true)

    const purgeRes = await controller.handle(
      new Request('http://127.0.0.1/api/db/cache/purge', { method: 'POST' }),
    )
    expect(purgeRes.status).toBe(200)
    const purgeBody = (await purgeRes.json()) as {
      ok: boolean
      purged: number
      cache: { hitRate: number | null; enabled: boolean }
    }
    expect(purgeBody.purged).toBe(1)
    expect(purgeBody.cache.enabled).toBe(true)
    expect(purgeBody.cache.hitRate).toBeCloseTo(0.5)

    service.upsertSession(
      's-clear',
      {
        id: 's-clear',
        title: '待清空画布',
        document: createEmptyCanvasDocument({ id: 's-clear', title: '待清空画布' }),
      },
      true,
    )
    const healthRes = await controller.handle(new Request('http://127.0.0.1/api/db/health'))
    const healthBody = (await healthRes.json()) as {
      schemaVersion: number
      engine: { storageMode: string }
      sessionSummaries: Array<{ title: string; isActive: boolean }>
    }
    expect(healthBody.schemaVersion).toBe(3)
    expect(healthBody.engine.storageMode).toBe('memory')
    expect(healthBody.sessionSummaries).toHaveLength(1)
    expect(healthBody.sessionSummaries[0]?.title).toBe('待清空画布')

    const clearSessionsRes = await controller.handle(
      new Request('http://127.0.0.1/api/db/sessions', { method: 'DELETE' }),
    )
    expect(clearSessionsRes.status).toBe(200)
    expect(await clearSessionsRes.json()).toEqual({ ok: true, cleared: 1 })
    expect(service.loadSessionsState().sessions).toHaveLength(0)
  })
})
