/**
 * SQLite 面向对象 Repository 数据访问层。
 *
 * 架构分层：
 * - `BaseRepository<TEntity, TKey>`：抽象基类，统一数据库连接持有、表计数与事务封装；
 * - `CanvasSessionRepository`：画布会话与文档快照持久化；
 * - `TransactionRepository`：归因事务流持久化（按 session / episode 查询与上限裁剪）；
 * - `AgentEventRepository`：Agent 执行会话事件日志持久化（遵守 1000 条上限）；
 * - `LlmCacheRepository`：大模型响应缓存持久化与命中统计。
 */

import type { DatabaseSync } from 'node:sqlite'
import type { CanvasDocument } from '../../shared/element.js'
import type { AttributedTransaction } from '../../shared/transaction.js'
import type { SqliteDatabaseManager } from './database.js'

export const DEFAULT_MAX_SESSION_TRANSACTIONS = 200
export const DEFAULT_MAX_AGENT_EVENTS = 1000
export const DEFAULT_MAX_LLM_CACHE_ENTRIES = 500

export interface CanvasSessionRecord {
  readonly id: string
  readonly title: string
  readonly document: CanvasDocument
  readonly isActive: boolean
  readonly createdAt: number
  readonly updatedAt: number
}

export interface UpsertCanvasSessionInput {
  readonly id: string
  readonly title: string
  readonly document: CanvasDocument
  readonly isActive?: boolean
  readonly updatedAt?: number
}

export interface CanvasTransactionRecord {
  readonly id: string
  readonly sessionId: string
  readonly seq: number
  readonly transaction: AttributedTransaction
  readonly createdAt: number
}

export interface StoredAgentEventInput {
  readonly id: string
  readonly turnId: string
  readonly kind: string
  readonly at: number
  readonly [key: string]: unknown
}

export interface AgentEventRecord {
  readonly id: string
  readonly sessionId: string
  readonly turnId: string
  readonly kind: string
  readonly seq: number
  readonly event: StoredAgentEventInput
  readonly createdAt: number
}

export interface LlmCacheEntry {
  readonly cacheKey: string
  readonly provider: string
  readonly model: string
  readonly requestHash: string
  readonly responseJson: string
  readonly hitCount: number
  readonly createdAt: number
  readonly expiresAt: number | null
}

export interface PutLlmCacheInput {
  readonly cacheKey: string
  readonly provider: string
  readonly model: string
  readonly requestHash: string
  readonly responseJson: string
  readonly createdAt?: number
  readonly expiresAt?: number | null
  readonly maxEntries?: number
}

export interface LlmCacheStats {
  readonly entryCount: number
  readonly totalHits: number
}

export interface LlmCacheDetailedStats extends LlmCacheStats {
  readonly expiredCount: number
  readonly maxEntries: number
  readonly totalBytes: number
}

export interface CanvasSessionDiagnosticSummary {
  readonly id: string
  readonly title: string
  readonly isActive: boolean
  readonly elementCount: number
  readonly transactionCount: number
  readonly agentEventCount: number
  readonly updatedAt: number
}

export interface RuntimeSettingRecord {
  readonly key: string
  readonly valueJson: string
  readonly updatedAt: number
}

/** 作用域历史记录联合主键（画布会话 ID + 事务或事件 ID）。 */
export type HistoryKey = readonly [sessionId: string, id: string]

/** 顶层泛型仓储契约，统一约束实体计数、主键查询与主键删除操作。 */
export interface Repository<TEntity, TKey = string> {
  count(): number
  findById(id: TKey): TEntity | null
  deleteById(id: TKey): boolean
}

/**
 * 抽象仓储基类，封装共享数据库连接与公共表操作。
 */
export abstract class BaseRepository<TEntity, TKey = string> implements Repository<TEntity, TKey> {
  protected readonly dbManager: SqliteDatabaseManager
  protected readonly tableName: string

  protected constructor(dbManager: SqliteDatabaseManager, tableName: string) {
    this.dbManager = dbManager
    this.tableName = tableName
  }

  protected get connection(): DatabaseSync {
    return this.dbManager.getConnection()
  }

  protected runInTransaction<TResult>(work: (db: DatabaseSync) => TResult): TResult {
    return this.dbManager.runInTransaction(work)
  }

  /** 返回当前表记录总数。 */
  public count(): number {
    const row = this.connection.prepare(`SELECT COUNT(*) AS cnt FROM ${this.tableName}`).get() as
      { cnt: number } | undefined
    return row?.cnt ?? 0
  }

  public abstract findById(id: TKey): TEntity | null
  public abstract deleteById(id: TKey): boolean
}

interface RawSessionRow {
  id: string
  title: string
  document_json: string
  is_active: number
  created_at: number
  updated_at: number
}

/**
 * 画布会话仓储。
 */
export class CanvasSessionRepository extends BaseRepository<CanvasSessionRecord, string> {
  constructor(dbManager: SqliteDatabaseManager) {
    super(dbManager, 'canvas_sessions')
  }

  private mapRow(row: RawSessionRow): CanvasSessionRecord {
    return {
      id: row.id,
      title: row.title,
      document: JSON.parse(row.document_json) as CanvasDocument,
      isActive: row.is_active === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  public findAll(): CanvasSessionRecord[] {
    const rows = this.connection
      .prepare(
        `SELECT id, title, document_json, is_active, created_at, updated_at
         FROM canvas_sessions
         ORDER BY updated_at DESC, created_at DESC`,
      )
      .all() as unknown as RawSessionRow[]
    return rows.map((row) => this.mapRow(row))
  }

  public findById(id: string): CanvasSessionRecord | null {
    const row = this.connection
      .prepare(
        `SELECT id, title, document_json, is_active, created_at, updated_at
         FROM canvas_sessions
         WHERE id = ?`,
      )
      .get(id) as RawSessionRow | undefined
    return row === undefined ? null : this.mapRow(row)
  }

  public findActiveId(): string | null {
    const row = this.connection
      .prepare('SELECT id FROM canvas_sessions WHERE is_active = 1 LIMIT 1')
      .get() as { id: string } | undefined
    return row?.id ?? null
  }

  public upsert(input: UpsertCanvasSessionInput): CanvasSessionRecord {
    return this.runInTransaction((db) => {
      const existing = db
        .prepare('SELECT created_at, is_active FROM canvas_sessions WHERE id = ?')
        .get(input.id) as { created_at: number; is_active: number } | undefined
      const now = input.updatedAt ?? Date.now()
      const createdAt = existing?.created_at ?? input.document.createdAt ?? now
      const isActive =
        input.isActive !== undefined ? (input.isActive ? 1 : 0) : (existing?.is_active ?? 0)

      if (isActive === 1) {
        db.prepare('UPDATE canvas_sessions SET is_active = 0 WHERE id != ?').run(input.id)
      }

      db.prepare(
        `INSERT INTO canvas_sessions (id, title, document_json, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           document_json = excluded.document_json,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at`,
      ).run(input.id, input.title, JSON.stringify(input.document), isActive, createdAt, now)

      return this.findById(input.id)!
    })
  }

  public setActive(id: string): boolean {
    return this.runInTransaction((db) => {
      const exists = db.prepare('SELECT 1 FROM canvas_sessions WHERE id = ?').get(id)
      if (exists === undefined) return false
      db.prepare('UPDATE canvas_sessions SET is_active = CASE WHEN id = ? THEN 1 ELSE 0 END').run(
        id,
      )
      return true
    })
  }

  /**
   * 原子替换整组画布会话（保留已有会话 `created_at`，清理已移除会话并级联删除关联数据）。
   */
  public replaceAll(sessions: readonly UpsertCanvasSessionInput[], activeId: string): void {
    this.runInTransaction((db) => {
      const existingRows = db.prepare('SELECT id, created_at FROM canvas_sessions').all() as Array<{
        id: string
        created_at: number
      }>
      const createdAtById = new Map(existingRows.map((row) => [row.id, row.created_at]))
      const incomingIds = new Set(sessions.map((s) => s.id))

      const deleteStmt = db.prepare('DELETE FROM canvas_sessions WHERE id = ?')
      for (const row of existingRows) {
        if (!incomingIds.has(row.id)) {
          deleteStmt.run(row.id)
        }
      }

      const effectiveActiveId = incomingIds.has(activeId) ? activeId : (sessions[0]?.id ?? '')
      const upsertStmt = db.prepare(
        `INSERT INTO canvas_sessions (id, title, document_json, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           document_json = excluded.document_json,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at`,
      )

      const now = Date.now()
      for (const session of sessions) {
        const updatedAt = session.updatedAt ?? now
        const createdAt = createdAtById.get(session.id) ?? session.document.createdAt ?? updatedAt
        upsertStmt.run(
          session.id,
          session.title,
          JSON.stringify(session.document),
          session.id === effectiveActiveId ? 1 : 0,
          createdAt,
          updatedAt,
        )
      }
    })
  }

  public deleteById(id: string): boolean {
    const result = this.connection.prepare('DELETE FROM canvas_sessions WHERE id = ?').run(id)
    return result.changes > 0
  }

  /** 单事务清空全部画布会话（依赖外键级联自动清理关联事务与 Agent 事件）。 */
  public clearAll(): number {
    const result = this.connection.prepare('DELETE FROM canvas_sessions').run()
    return Number(result.changes)
  }

  /** 跨三表关联聚合每张画布的元素规模、归因事务数与 Agent 审计事件数。 */
  public listSessionDiagnostics(limit: number = 20): CanvasSessionDiagnosticSummary[] {
    const rows = this.connection
      .prepare(
        `SELECT
           s.id,
           s.title,
           s.is_active,
           s.updated_at,
           s.document_json,
           COUNT(DISTINCT t.id) AS tx_count,
           COUNT(DISTINCT e.id) AS event_count
         FROM canvas_sessions s
         LEFT JOIN canvas_transactions t ON t.session_id = s.id
         LEFT JOIN agent_session_events e ON e.session_id = s.id
         GROUP BY s.id
         ORDER BY s.is_active DESC, s.updated_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string
      title: string
      is_active: number
      updated_at: number
      document_json: string
      tx_count: number
      event_count: number
    }>

    return rows.map((row) => {
      let elementCount = 0
      try {
        const parsed = JSON.parse(row.document_json) as { elements?: Record<string, unknown> }
        if (parsed.elements && typeof parsed.elements === 'object') {
          elementCount = Object.keys(parsed.elements).length
        }
      } catch {
        elementCount = 0
      }
      return {
        id: row.id,
        title: row.title,
        isActive: row.is_active === 1,
        elementCount,
        transactionCount: row.tx_count ?? 0,
        agentEventCount: row.event_count ?? 0,
        updatedAt: row.updated_at,
      }
    })
  }
}

interface RawTransactionRow {
  id: string
  session_id: string
  seq: number
  payload_json: string
  created_at: number
}

/**
 * 归因事务仓储。
 */
export class TransactionRepository extends BaseRepository<
  CanvasTransactionRecord,
  HistoryKey
> {
  constructor(dbManager: SqliteDatabaseManager) {
    super(dbManager, 'canvas_transactions')
  }

  private mapRow(row: RawTransactionRow): CanvasTransactionRecord {
    return {
      id: row.id,
      sessionId: row.session_id,
      seq: row.seq,
      transaction: JSON.parse(row.payload_json) as AttributedTransaction,
      createdAt: row.created_at,
    }
  }

  public findById([sessionId, id]: HistoryKey): CanvasTransactionRecord | null {
    const row = this.connection
      .prepare(
        `SELECT id, session_id, seq, payload_json, created_at
         FROM canvas_transactions
         WHERE session_id = ? AND id = ?`,
      )
      .get(sessionId, id) as RawTransactionRow | undefined
    return row === undefined ? null : this.mapRow(row)
  }

  public findBySessionId(
    sessionId: string,
    limit: number = DEFAULT_MAX_SESSION_TRANSACTIONS,
  ): AttributedTransaction[] {
    const rows = this.connection
      .prepare(
        `SELECT id, session_id, seq, payload_json, created_at
         FROM (
           SELECT id, session_id, seq, payload_json, created_at
           FROM canvas_transactions
           WHERE session_id = ?
           ORDER BY seq DESC
           LIMIT ?
         )
         ORDER BY seq ASC`,
      )
      .all(sessionId, limit) as unknown as RawTransactionRow[]
    return rows.map((row) => JSON.parse(row.payload_json) as AttributedTransaction)
  }

  public findByEpisode(sessionId: string, episode: string): AttributedTransaction[] {
    const rows = this.connection
      .prepare(
        `SELECT payload_json
         FROM canvas_transactions
         WHERE session_id = ? AND episode = ?
         ORDER BY seq ASC`,
      )
      .all(sessionId, episode) as Array<{ payload_json: string }>
    return rows.map((row) => JSON.parse(row.payload_json) as AttributedTransaction)
  }

  public replaceSessionTransactions(
    sessionId: string,
    transactions: readonly AttributedTransaction[],
    maxTransactions: number = DEFAULT_MAX_SESSION_TRANSACTIONS,
  ): void {
    const bounded = transactions.slice(-maxTransactions)
    this.runInTransaction((db) => {
      db.prepare('DELETE FROM canvas_transactions WHERE session_id = ?').run(sessionId)
      const insertStmt = db.prepare(
        `INSERT INTO canvas_transactions
           (id, session_id, seq, origin, actor_id, episode, hlc, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id,id) DO UPDATE SET
           seq = excluded.seq,
           origin = excluded.origin,
           actor_id = excluded.actor_id,
           episode = excluded.episode,
           hlc = excluded.hlc,
           payload_json = excluded.payload_json`,
      )
      bounded.forEach((tx, index) => {
        const createdAt = Number.isFinite(tx.hlc.physical) ? tx.hlc.physical : Date.now()
        insertStmt.run(
          tx.id,
          sessionId,
          index + 1,
          tx.origin,
          tx.actorId,
          tx.episode,
          `${tx.hlc.physical}:${tx.hlc.counter}`,
          JSON.stringify(tx),
          createdAt,
        )
      })
    })
  }

  public append(
    sessionId: string,
    tx: AttributedTransaction,
    maxTransactions: number = DEFAULT_MAX_SESSION_TRANSACTIONS,
  ): void {
    this.runInTransaction((db) => {
      const maxRow = db
        .prepare(
          'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM canvas_transactions WHERE session_id = ?',
        )
        .get(sessionId) as { max_seq: number } | undefined
      const nextSeq = (maxRow?.max_seq ?? 0) + 1
      const createdAt = Number.isFinite(tx.hlc.physical) ? tx.hlc.physical : Date.now()
      db.prepare(
        `INSERT INTO canvas_transactions
           (id, session_id, seq, origin, actor_id, episode, hlc, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id,id) DO UPDATE SET
           origin = excluded.origin,
           actor_id = excluded.actor_id,
           episode = excluded.episode,
           hlc = excluded.hlc,
           payload_json = excluded.payload_json`,
      ).run(
        tx.id,
        sessionId,
        nextSeq,
        tx.origin,
        tx.actorId,
        tx.episode,
        `${tx.hlc.physical}:${tx.hlc.counter}`,
        JSON.stringify(tx),
        createdAt,
      )

      db.prepare(
        `DELETE FROM canvas_transactions
         WHERE session_id = ? AND id NOT IN (
           SELECT id FROM canvas_transactions
           WHERE session_id = ?
           ORDER BY seq DESC
           LIMIT ?
         )`,
      ).run(sessionId, sessionId, maxTransactions)
    })
  }

  public deleteById([sessionId, id]: HistoryKey): boolean {
    const result = this.connection
      .prepare('DELETE FROM canvas_transactions WHERE session_id = ? AND id = ?')
      .run(sessionId, id)
    return result.changes > 0
  }

  public deleteBySessionId(sessionId: string): number {
    const result = this.connection
      .prepare('DELETE FROM canvas_transactions WHERE session_id = ?')
      .run(sessionId)
    return Number(result.changes)
  }
}

interface RawAgentEventRow {
  id: string
  session_id: string
  turn_id: string
  kind: string
  seq: number
  payload_json: string
  created_at: number
}

/**
 * Agent 会话事件仓储（支持按画布 ID 持久化与 1000 条上限裁剪）。
 */
export class AgentEventRepository extends BaseRepository<
  AgentEventRecord,
  HistoryKey
> {
  constructor(dbManager: SqliteDatabaseManager) {
    super(dbManager, 'agent_session_events')
  }

  private mapRow(row: RawAgentEventRow): AgentEventRecord {
    return {
      id: row.id,
      sessionId: row.session_id,
      turnId: row.turn_id,
      kind: row.kind,
      seq: row.seq,
      event: JSON.parse(row.payload_json) as StoredAgentEventInput,
      createdAt: row.created_at,
    }
  }

  public findById([sessionId, id]: HistoryKey): AgentEventRecord | null {
    const row = this.connection
      .prepare(
        `SELECT id, session_id, turn_id, kind, seq, payload_json, created_at
         FROM agent_session_events
         WHERE session_id = ? AND id = ?`,
      )
      .get(sessionId, id) as RawAgentEventRow | undefined
    return row === undefined ? null : this.mapRow(row)
  }

  public findBySessionId(
    sessionId: string,
    limit: number = DEFAULT_MAX_AGENT_EVENTS,
  ): StoredAgentEventInput[] {
    const rows = this.connection
      .prepare(
        `SELECT payload_json
         FROM (
           SELECT seq, payload_json
           FROM agent_session_events
           WHERE session_id = ?
           ORDER BY seq DESC
           LIMIT ?
         )
         ORDER BY seq ASC`,
      )
      .all(sessionId, limit) as Array<{ payload_json: string }>
    return rows.map((row) => JSON.parse(row.payload_json) as StoredAgentEventInput)
  }

  public replaceSessionEvents(
    sessionId: string,
    events: readonly StoredAgentEventInput[],
    maxEvents: number = DEFAULT_MAX_AGENT_EVENTS,
  ): void {
    const bounded = events.slice(-maxEvents)
    this.runInTransaction((db) => {
      db.prepare('DELETE FROM agent_session_events WHERE session_id = ?').run(sessionId)
      const insertStmt = db.prepare(
        `INSERT INTO agent_session_events
           (id, session_id, turn_id, kind, seq, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id,id) DO UPDATE SET
           turn_id = excluded.turn_id,
           kind = excluded.kind,
           seq = excluded.seq,
           payload_json = excluded.payload_json`,
      )
      bounded.forEach((event, index) => {
        insertStmt.run(
          event.id,
          sessionId,
          event.turnId,
          event.kind,
          index + 1,
          JSON.stringify(event),
          event.at,
        )
      })
    })
  }

  public deleteById([sessionId, id]: HistoryKey): boolean {
    const result = this.connection
      .prepare('DELETE FROM agent_session_events WHERE session_id = ? AND id = ?')
      .run(sessionId, id)
    return result.changes > 0
  }

  public deleteBySessionId(sessionId: string): number {
    const result = this.connection
      .prepare('DELETE FROM agent_session_events WHERE session_id = ?')
      .run(sessionId)
    return Number(result.changes)
  }
}

interface RawLlmCacheRow {
  cache_key: string
  provider: string
  model: string
  request_hash: string
  response_json: string
  hit_count: number
  created_at: number
  expires_at: number | null
}

/**
 * 大模型请求响应缓存仓储。
 */
export class LlmCacheRepository extends BaseRepository<LlmCacheEntry, string> {
  constructor(dbManager: SqliteDatabaseManager) {
    super(dbManager, 'llm_cache')
  }

  private mapRow(row: RawLlmCacheRow): LlmCacheEntry {
    return {
      cacheKey: row.cache_key,
      provider: row.provider,
      model: row.model,
      requestHash: row.request_hash,
      responseJson: row.response_json,
      hitCount: row.hit_count,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }
  }

  public findById(cacheKey: string): LlmCacheEntry | null {
    const row = this.connection
      .prepare(
        `SELECT cache_key, provider, model, request_hash, response_json, hit_count, created_at, expires_at
         FROM llm_cache
         WHERE cache_key = ?`,
      )
      .get(cacheKey) as RawLlmCacheRow | undefined
    return row === undefined ? null : this.mapRow(row)
  }

  /**
   * 命中有效缓存时原子自增 `hit_count`；过期条目自动清理并返回 null。
   */
  public getValidEntry(cacheKey: string, nowMs: number = Date.now()): LlmCacheEntry | null {
    return this.runInTransaction((db) => {
      const row = db
        .prepare(
          `SELECT cache_key, provider, model, request_hash, response_json, hit_count, created_at, expires_at
           FROM llm_cache
           WHERE cache_key = ?`,
        )
        .get(cacheKey) as RawLlmCacheRow | undefined
      if (row === undefined) return null
      if (row.expires_at !== null && row.expires_at <= nowMs) {
        db.prepare('DELETE FROM llm_cache WHERE cache_key = ?').run(cacheKey)
        return null
      }
      db.prepare('UPDATE llm_cache SET hit_count = hit_count + 1 WHERE cache_key = ?').run(cacheKey)
      return {
        ...this.mapRow(row),
        hitCount: row.hit_count + 1,
      }
    })
  }

  public setEntry(input: PutLlmCacheInput): LlmCacheEntry {
    const now = input.createdAt ?? Date.now()
    const expiresAt = input.expiresAt ?? null
    const maxEntries = input.maxEntries ?? DEFAULT_MAX_LLM_CACHE_ENTRIES
    return this.runInTransaction((db) => {
      db.prepare(
        `INSERT INTO llm_cache
           (cache_key, provider, model, request_hash, response_json, hit_count, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           provider = excluded.provider,
           model = excluded.model,
           request_hash = excluded.request_hash,
           response_json = excluded.response_json,
           hit_count = 0,
           created_at = excluded.created_at,
           expires_at = excluded.expires_at`,
      ).run(
        input.cacheKey,
        input.provider,
        input.model,
        input.requestHash,
        input.responseJson,
        now,
        expiresAt,
      )

      db.prepare(
        `DELETE FROM llm_cache
         WHERE cache_key NOT IN (
           SELECT cache_key FROM llm_cache
           ORDER BY created_at DESC
           LIMIT ?
         )`,
      ).run(maxEntries)

      return this.findById(input.cacheKey)!
    })
  }

  public deleteById(cacheKey: string): boolean {
    const result = this.connection
      .prepare('DELETE FROM llm_cache WHERE cache_key = ?')
      .run(cacheKey)
    return result.changes > 0
  }

  public clearAll(): number {
    const result = this.connection.prepare('DELETE FROM llm_cache').run()
    return Number(result.changes)
  }

  /** 主动清理已过期缓存条目，返回清理条数。 */
  public purgeExpired(nowMs: number = Date.now()): number {
    const result = this.connection
      .prepare('DELETE FROM llm_cache WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(nowMs)
    return Number(result.changes)
  }

  public getStats(): LlmCacheStats {
    const row = this.connection
      .prepare(
        `SELECT COUNT(*) AS entry_count, COALESCE(SUM(hit_count), 0) AS total_hits
         FROM llm_cache`,
      )
      .get() as { entry_count: number; total_hits: number } | undefined
    return {
      entryCount: row?.entry_count ?? 0,
      totalHits: row?.total_hits ?? 0,
    }
  }

  public getDetailedStats(
    nowMs: number = Date.now(),
    maxEntries: number = DEFAULT_MAX_LLM_CACHE_ENTRIES,
  ): LlmCacheDetailedStats {
    const row = this.connection
      .prepare(
        `SELECT
           COUNT(*) AS entry_count,
           COALESCE(SUM(CASE WHEN expires_at IS NOT NULL AND expires_at <= ? THEN 1 ELSE 0 END), 0) AS expired_count,
           COALESCE(SUM(hit_count), 0) AS total_hits,
           COALESCE(SUM(LENGTH(response_json)), 0) AS total_bytes
         FROM llm_cache`,
      )
      .get(nowMs) as
      | {
          entry_count: number
          expired_count: number
          total_hits: number
          total_bytes: number
        }
      | undefined
    return {
      entryCount: row?.entry_count ?? 0,
      expiredCount: row?.expired_count ?? 0,
      maxEntries,
      totalHits: row?.total_hits ?? 0,
      totalBytes: row?.total_bytes ?? 0,
    }
  }
}

interface RawRuntimeSettingRow {
  key: string
  value_json: string
  updated_at: number
}

/**
 * 运行时轻量配置仓储（持久化推理缓存热开关与累计请求命中指标）。
 */
export class RuntimeSettingsRepository extends BaseRepository<RuntimeSettingRecord, string> {
  constructor(dbManager: SqliteDatabaseManager) {
    super(dbManager, 'runtime_settings')
  }

  public findById(key: string): RuntimeSettingRecord | null {
    const row = this.connection
      .prepare('SELECT key, value_json, updated_at FROM runtime_settings WHERE key = ?')
      .get(key) as RawRuntimeSettingRow | undefined
    if (row === undefined) return null
    return {
      key: row.key,
      valueJson: row.value_json,
      updatedAt: row.updated_at,
    }
  }

  public getJson<TValue>(key: string): TValue | undefined {
    const record = this.findById(key)
    if (record === null) return undefined
    try {
      return JSON.parse(record.valueJson) as TValue
    } catch {
      return undefined
    }
  }

  public setJson<TValue>(key: string, value: TValue, updatedAt: number = Date.now()): void {
    this.connection
      .prepare(
        `INSERT INTO runtime_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), updatedAt)
  }

  public deleteById(key: string): boolean {
    const result = this.connection.prepare('DELETE FROM runtime_settings WHERE key = ?').run(key)
    return result.changes > 0
  }
}
