import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createEmptyCanvasDocument } from '../../shared/element.js'
import { createHlc, type AttributedTransaction } from '../../shared/transaction.js'
import { SqliteDatabaseManager } from '../db/database.js'
import {
  AgentEventRepository,
  BaseRepository,
  CanvasSessionRepository,
  LlmCacheRepository,
  TransactionRepository,
} from '../db/repositories.js'

function makeTransaction(id: string, episode = 'ep-1', physical = 1000): AttributedTransaction {
  return {
    id,
    origin: 'user',
    actorId: 'local-user',
    episode,
    hlc: createHlc(physical, 0),
    operations: [],
  }
}

describe('SQLite OOP Repositories', () => {
  let dbManager: SqliteDatabaseManager
  let sessions: CanvasSessionRepository
  let transactions: TransactionRepository
  let agentEvents: AgentEventRepository
  let llmCache: LlmCacheRepository

  beforeEach(() => {
    dbManager = new SqliteDatabaseManager({ dbPath: ':memory:' })
    sessions = new CanvasSessionRepository(dbManager)
    transactions = new TransactionRepository(dbManager)
    agentEvents = new AgentEventRepository(dbManager)
    llmCache = new LlmCacheRepository(dbManager)
  })

  afterEach(() => {
    dbManager.close()
  })

  it('所有仓储均继承 BaseRepository 抽象基类并支持 count / CRUD', () => {
    expect(sessions).toBeInstanceOf(BaseRepository)
    expect(transactions).toBeInstanceOf(BaseRepository)
    expect(agentEvents).toBeInstanceOf(BaseRepository)
    expect(llmCache).toBeInstanceOf(BaseRepository)

    const doc = createEmptyCanvasDocument({ id: 'doc-1', title: '画布一' })
    const saved = sessions.upsert({
      id: 'canvas-1',
      title: '画布一',
      document: doc,
      isActive: true,
      updatedAt: 1000,
    })
    expect(saved.id).toBe('canvas-1')
    expect(saved.isActive).toBe(true)
    expect(sessions.count()).toBe(1)
    expect(sessions.findActiveId()).toBe('canvas-1')

    const found = sessions.findById('canvas-1')
    expect(found?.document.id).toBe('doc-1')
    expect(sessions.deleteById('canvas-1')).toBe(true)
    expect(sessions.findById('canvas-1')).toBeNull()
  })

  it('replaceAll 保证只有一个活跃会话，且删除会话会级联清除事务与 Agent 事件', () => {
    sessions.replaceAll(
      [
        {
          id: 'c1',
          title: '画布 A',
          document: createEmptyCanvasDocument({ id: 'd1', title: '画布 A' }),
          updatedAt: 100,
        },
        {
          id: 'c2',
          title: '画布 B',
          document: createEmptyCanvasDocument({ id: 'd2', title: '画布 B' }),
          updatedAt: 200,
        },
      ],
      'c2',
    )
    expect(sessions.findActiveId()).toBe('c2')
    expect(sessions.setActive('c1')).toBe(true)
    expect(sessions.findActiveId()).toBe('c1')

    transactions.replaceSessionTransactions('c1', [
      makeTransaction('tx-1', 'ep-a', 100),
      makeTransaction('tx-2', 'ep-b', 200),
    ])
    agentEvents.replaceSessionEvents('c1', [
      { id: 'ev-1', turnId: 't-1', kind: 'user', at: 100, text: '你好' },
      { id: 'ev-2', turnId: 't-1', kind: 'assistant', at: 101, text: '收到' },
    ])

    expect(transactions.count()).toBe(2)
    expect(agentEvents.count()).toBe(2)
    expect(transactions.findByEpisode('c1', 'ep-b')).toHaveLength(1)

    // 删除 c1 应级联清除 canvas_transactions 与 agent_session_events
    expect(sessions.deleteById('c1')).toBe(true)
    expect(transactions.count()).toBe(0)
    expect(agentEvents.count()).toBe(0)
  })

  it('复制保留同 ID 历史，删除副本不影响原画布', () => {
    for (const id of ['original', 'copy']) {
      sessions.upsert({ id, title: id, document: createEmptyCanvasDocument({ id, title: id }) })
      transactions.replaceSessionTransactions(id, [makeTransaction('same')])
      agentEvents.replaceSessionEvents(id, [
        { id: 'same', turnId: 'turn', kind: 'user', at: 123, text: id },
      ])
    }
    expect(transactions.count()).toBe(2)
    expect(agentEvents.findById(['copy', 'same'])?.event.text).toBe('copy')
    sessions.deleteById('copy')
    expect(transactions.findById(['original', 'same'])?.transaction.id).toBe('same')
    expect(agentEvents.findById(['original', 'same'])?.event.text).toBe('original')
  })

  it('TransactionRepository 与 AgentEventRepository 遵守容量上限裁剪', () => {
    sessions.upsert({
      id: 'c-limit',
      title: '上限测试',
      document: createEmptyCanvasDocument({ id: 'd-limit', title: '上限测试' }),
      isActive: true,
    })

    for (let i = 1; i <= 5; i += 1) {
      transactions.append('c-limit', makeTransaction(`tx-${i}`, 'ep-1', 1000 + i), 3)
    }
    expect(transactions.findBySessionId('c-limit', 10).map((t) => t.id)).toEqual([
      'tx-3',
      'tx-4',
      'tx-5',
    ])

    const events = Array.from({ length: 5 }, (_, idx) => ({
      id: `ev-${idx + 1}`,
      turnId: 'turn-1',
      kind: 'assistant',
      at: 2000 + idx,
      text: `msg-${idx + 1}`,
    }))
    agentEvents.replaceSessionEvents('c-limit', events, 3)
    expect(agentEvents.findBySessionId('c-limit', 10).map((e) => e.id)).toEqual([
      'ev-3',
      'ev-4',
      'ev-5',
    ])
  })

  it('LlmCacheRepository 支持命中计数、过期失效与清空统计', () => {
    llmCache.setEntry({
      cacheKey: 'k-valid',
      provider: 'openai-compatible',
      model: 'deepseek/deepseek-flash',
      requestHash: 'h1',
      responseJson: '{"text":"ok"}',
      createdAt: 1000,
      expiresAt: 5000,
    })
    llmCache.setEntry({
      cacheKey: 'k-expired',
      provider: 'openai-compatible',
      model: 'deepseek/deepseek-flash',
      requestHash: 'h2',
      responseJson: '{"text":"old"}',
      createdAt: 1000,
      expiresAt: 1500,
    })

    const hit1 = llmCache.getValidEntry('k-valid', 2000)
    const hit2 = llmCache.getValidEntry('k-valid', 2500)
    expect(hit1?.hitCount).toBe(1)
    expect(hit2?.hitCount).toBe(2)

    expect(llmCache.getValidEntry('k-expired', 2000)).toBeNull()
    expect(llmCache.findById('k-expired')).toBeNull()

    expect(llmCache.getStats()).toEqual({ entryCount: 1, totalHits: 2 })
    expect(llmCache.clearAll()).toBe(1)
    expect(llmCache.getStats()).toEqual({ entryCount: 0, totalHits: 0 })
  })
})
