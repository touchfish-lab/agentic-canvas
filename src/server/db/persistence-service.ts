/**
 * SQLite 持久化领域服务门面（OOP Facade）。
 *
 * 职责：
 * - 统一协调 `CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository` 与 `LlmCacheRepository`；
 * - 在入库边界校验 `CanvasDocument` 结构不变量（含 connector 悬空引用检查）与 `AttributedTransaction` 合法性；
 * - 对外提供多画布状态同步、Agent 事件持久化、健康统计与缓存管理方法。
 */

import {
  CURRENT_SCHEMA_VERSION,
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../shared/element.js'
import {
  type AttributedTransaction,
  validateTransactionAttribution,
} from '../../shared/transaction.js'
import { SqliteDatabaseManager, type SqliteDatabaseOptions } from './database.js'
import {
  AgentEventRepository,
  CanvasSessionRepository,
  DEFAULT_MAX_AGENT_EVENTS,
  DEFAULT_MAX_SESSION_TRANSACTIONS,
  LlmCacheRepository,
  TransactionRepository,
  type LlmCacheStats,
  type StoredAgentEventInput,
} from './repositories.js'

export class PersistenceValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PersistenceValidationError'
  }
}

export interface PersistedCanvasSession {
  readonly id: string
  readonly title: string
  readonly document: CanvasDocument
  readonly transactions: readonly AttributedTransaction[]
  readonly updatedAt: number
  /** 该画布在 `agent_session_events` 表中是否存在持久化的对话事件 */
  readonly hasAgentEvents?: boolean
}

export interface PersistedSessionsState {
  readonly sessions: readonly PersistedCanvasSession[]
  readonly activeId: string | null
}

export interface DatabaseHealthSummary {
  readonly ok: true
  readonly dbPath: string
  readonly schemaVersion: number
  readonly counts: {
    readonly sessions: number
    readonly transactions: number
    readonly agentEvents: number
    readonly llmCacheEntries: number
    readonly llmCacheHits: number
  }
}

const VALID_ELEMENT_TYPES = new Set(['text', 'shape', 'image', 'connector', 'scene'])
const DEFAULT_UNTITLED_TITLE_PATTERN = /^未命名画布(?: \d+)?$/

function isDefaultUntitledTitle(title: string): boolean {
  return DEFAULT_UNTITLED_TITLE_PATTERN.test(title.trim())
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFinitePoint(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  return (
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  )
}

function isFiniteSize(value: unknown): boolean {
  if (!isPlainObject(value)) return false
  return (
    typeof value.width === 'number' &&
    Number.isFinite(value.width) &&
    value.width >= 0 &&
    typeof value.height === 'number' &&
    Number.isFinite(value.height) &&
    value.height >= 0
  )
}

/**
 * 在服务端持久化边界校验画布文档与结构不变量（防止脏数据写入 SQLite）。
 */
export function assertValidCanvasDocument(value: unknown): asserts value is CanvasDocument {
  if (!isPlainObject(value)) {
    throw new PersistenceValidationError('画布文档必须是对象')
  }
  if (
    typeof value.schemaVersion !== 'number' ||
    !Number.isInteger(value.schemaVersion) ||
    value.schemaVersion < 1 ||
    value.schemaVersion > CURRENT_SCHEMA_VERSION
  ) {
    throw new PersistenceValidationError(
      `画布文档 schemaVersion 非法或不受支持（允许范围 1~${CURRENT_SCHEMA_VERSION}）`,
    )
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    throw new PersistenceValidationError('画布文档缺少有效的 id')
  }
  if (typeof value.title !== 'string') {
    throw new PersistenceValidationError('画布文档 title 必须是字符串')
  }
  if (!isPlainObject(value.elements)) {
    throw new PersistenceValidationError('画布文档 elements 必须是映射对象')
  }

  const elements = value.elements as Record<string, unknown>
  for (const [key, rawElement] of Object.entries(elements)) {
    if (!isPlainObject(rawElement)) {
      throw new PersistenceValidationError(`画布元素 ${key} 必须是对象`)
    }
    if (typeof rawElement.id !== 'string' || rawElement.id !== key) {
      throw new PersistenceValidationError(`画布元素键名 ${key} 与元素 id 不一致`)
    }
    if (typeof rawElement.type !== 'string' || !VALID_ELEMENT_TYPES.has(rawElement.type)) {
      throw new PersistenceValidationError(`画布元素 ${key} 的类型 ${String(rawElement.type)} 非法`)
    }
    if (!isFinitePoint(rawElement.position) || !isFiniteSize(rawElement.size)) {
      throw new PersistenceValidationError(`画布元素 ${key} 的坐标或尺寸无效`)
    }
    if (rawElement.type === 'connector') {
      const fromId = rawElement.fromId
      const toId = rawElement.toId
      if (typeof fromId !== 'string' || typeof toId !== 'string' || fromId === '' || toId === '') {
        throw new PersistenceValidationError(`连线 ${key} 缺少有效的端点引用`)
      }
      if (fromId === toId) {
        throw new PersistenceValidationError(`连线 ${key} 不允许自环引用`)
      }
      if (!Object.prototype.hasOwnProperty.call(elements, fromId)) {
        throw new PersistenceValidationError(`连线 ${key} 的起点 ${fromId} 不存在`)
      }
      if (!Object.prototype.hasOwnProperty.call(elements, toId)) {
        throw new PersistenceValidationError(`连线 ${key} 的终点 ${toId} 不存在`)
      }
    }
  }
}

function parseSessionPayload(raw: unknown, expectedId?: string): PersistedCanvasSession {
  if (!isPlainObject(raw)) {
    throw new PersistenceValidationError('画布会话项必须是对象')
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (id === '') {
    throw new PersistenceValidationError('画布会话缺少有效的 id')
  }
  if (expectedId !== undefined && id !== expectedId) {
    throw new PersistenceValidationError(`路径会话 ID (${expectedId}) 与请求体 ID (${id}) 不一致`)
  }
  if (typeof raw.title !== 'string') {
    throw new PersistenceValidationError(`画布会话 ${id} 的 title 必须是字符串`)
  }
  assertValidCanvasDocument(raw.document)

  const rawTransactions = raw.transactions === undefined ? [] : raw.transactions
  if (!Array.isArray(rawTransactions)) {
    throw new PersistenceValidationError(`画布会话 ${id} 的 transactions 必须是数组`)
  }
  const transactions: AttributedTransaction[] = []
  for (const item of rawTransactions) {
    const verdict = validateTransactionAttribution(item)
    if (!verdict.ok) {
      throw new PersistenceValidationError(
        `画布会话 ${id} 包含非法事务：${verdict.error ?? '校验失败'}`,
      )
    }
    transactions.push(item as AttributedTransaction)
  }

  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()

  return {
    id,
    title: raw.title,
    document: raw.document as CanvasDocument & { elements: Record<string, CanvasElement> },
    transactions: transactions.slice(-DEFAULT_MAX_SESSION_TRANSACTIONS),
    updatedAt,
  }
}

function parseAgentEventsPayload(rawEvents: unknown): StoredAgentEventInput[] {
  if (!Array.isArray(rawEvents)) {
    throw new PersistenceValidationError('events 必须是数组')
  }
  const validated: StoredAgentEventInput[] = []
  for (const item of rawEvents) {
    if (!isPlainObject(item)) {
      throw new PersistenceValidationError('Agent 事件项必须是对象')
    }
    if (
      typeof item.id !== 'string' ||
      item.id.trim() === '' ||
      typeof item.turnId !== 'string' ||
      item.turnId.trim() === '' ||
      typeof item.kind !== 'string' ||
      item.kind.trim() === '' ||
      typeof item.at !== 'number' ||
      !Number.isFinite(item.at)
    ) {
      throw new PersistenceValidationError('Agent 事件缺少有效的 id / turnId / kind / at 字段')
    }
    validated.push(item as StoredAgentEventInput)
  }
  return validated.slice(-DEFAULT_MAX_AGENT_EVENTS)
}

/**
 * 服务端 SQLite 持久化业务服务。
 */
export class PersistenceService {
  private readonly dbManager: SqliteDatabaseManager
  private readonly sessionsRepo: CanvasSessionRepository
  private readonly transactionsRepo: TransactionRepository
  private readonly agentEventsRepo: AgentEventRepository
  private readonly llmCacheRepo: LlmCacheRepository

  constructor(options: SqliteDatabaseOptions = {}) {
    this.dbManager = new SqliteDatabaseManager(options)
    this.sessionsRepo = new CanvasSessionRepository(this.dbManager)
    this.transactionsRepo = new TransactionRepository(this.dbManager)
    this.agentEventsRepo = new AgentEventRepository(this.dbManager)
    this.llmCacheRepo = new LlmCacheRepository(this.dbManager)
  }

  public getLlmCacheRepository(): LlmCacheRepository {
    return this.llmCacheRepo
  }

  public getHealth(): DatabaseHealthSummary {
    const cacheStats = this.llmCacheRepo.getStats()
    return {
      ok: true,
      dbPath: this.dbManager.getDbPath(),
      schemaVersion: this.dbManager.getSchemaVersion(),
      counts: {
        sessions: this.sessionsRepo.count(),
        transactions: this.transactionsRepo.count(),
        agentEvents: this.agentEventsRepo.count(),
        llmCacheEntries: cacheStats.entryCount,
        llmCacheHits: cacheStats.totalHits,
      },
    }
  }

  private isEmptyDraftRow(row: {
    readonly id: string
    readonly title: string
    readonly document: CanvasDocument
  }): boolean {
    if (!isDefaultUntitledTitle(row.title)) return false
    if (Object.keys(row.document.elements).length > 0) return false
    if (this.transactionsRepo.findBySessionId(row.id, 1).length > 0) return false
    if (this.agentEventsRepo.findBySessionId(row.id, 1).length > 0) return false
    return true
  }

  /**
   * 原子清理历史残留的空白未命名草稿：在同一 SQLite 事务内复核默认标题、空文档、无事务且无 Agent 事件后再删除，
   * 绝不级联误删仅含对话记录的会话。
   */
  public pruneEmptyDraftSessions(): readonly string[] {
    const removed: string[] = []
    this.dbManager.runInTransaction(() => {
      for (const row of this.sessionsRepo.findAll()) {
        if (!this.isEmptyDraftRow(row)) continue
        if (this.sessionsRepo.deleteById(row.id)) {
          removed.push(row.id)
        }
      }
    })
    return removed
  }

  /**
   * 条件删除单个空草稿会话：仅当事务内复核仍为空白未命名、无元素、无事务且无 Agent 事件时才删除。
   */
  public deleteEmptyDraftSession(sessionId: string): boolean {
    const trimmedId = sessionId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('画布会话 ID 不能为空')
    }
    return this.dbManager.runInTransaction(() => {
      const row = this.sessionsRepo.findById(trimmedId)
      if (row === null || !this.isEmptyDraftRow(row)) return false
      return this.sessionsRepo.deleteById(trimmedId)
    })
  }

  public loadSessionsState(): PersistedSessionsState {
    const sessionRows = this.sessionsRepo.findAll()
    const sessionsWithEvents = this.agentEventsRepo.findSessionIdsWithEvents()
    const sessions: PersistedCanvasSession[] = sessionRows.map((row) => ({
      id: row.id,
      title: row.title,
      document: row.document,
      transactions: this.transactionsRepo.findBySessionId(row.id, DEFAULT_MAX_SESSION_TRANSACTIONS),
      updatedAt: row.updatedAt,
      ...(sessionsWithEvents.has(row.id) ? { hasAgentEvents: true } : {}),
    }))
    return {
      sessions,
      activeId: this.sessionsRepo.findActiveId() ?? sessions[0]?.id ?? null,
    }
  }

  public saveSessionsState(rawPayload: unknown): PersistedSessionsState {
    if (!isPlainObject(rawPayload) || !Array.isArray(rawPayload.sessions)) {
      throw new PersistenceValidationError('请求体必须包含 sessions 数组')
    }
    const parsedSessions = rawPayload.sessions.map((item) => parseSessionPayload(item))
    const activeId = typeof rawPayload.activeId === 'string' ? rawPayload.activeId : ''

    this.dbManager.runInTransaction(() => {
      // 浏览器快照可能只包含部分会话。自动同步只合并较新的记录，删除走显式 DELETE。
      if (rawPayload.merge === true) {
        for (const session of parsedSessions) {
          const existing = this.sessionsRepo.findById(session.id)
          if (existing && existing.updatedAt >= session.updatedAt) {
            if (session.id === activeId) this.sessionsRepo.setActive(activeId)
            continue
          }
          this.upsertSession(session.id, session, session.id === activeId)
        }
        return
      }
      this.sessionsRepo.replaceAll(parsedSessions, activeId)
      for (const session of parsedSessions) {
        this.transactionsRepo.replaceSessionTransactions(
          session.id,
          session.transactions,
          DEFAULT_MAX_SESSION_TRANSACTIONS,
        )
      }
    })

    return this.loadSessionsState()
  }

  public upsertSession(
    sessionId: string,
    rawPayload: unknown,
    markActive?: boolean,
  ): PersistedCanvasSession {
    const trimmedId = sessionId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('画布会话 ID 不能为空')
    }
    const parsed = parseSessionPayload(rawPayload, trimmedId)
    this.dbManager.runInTransaction(() => {
      this.sessionsRepo.upsert({
        id: parsed.id,
        title: parsed.title,
        document: parsed.document,
        updatedAt: parsed.updatedAt,
        ...(markActive === undefined ? {} : { isActive: markActive }),
      })
      this.transactionsRepo.replaceSessionTransactions(
        parsed.id,
        parsed.transactions,
        DEFAULT_MAX_SESSION_TRANSACTIONS,
      )
    })
    return {
      ...parsed,
      transactions: this.transactionsRepo.findBySessionId(
        parsed.id,
        DEFAULT_MAX_SESSION_TRANSACTIONS,
      ),
    }
  }

  public deleteSession(sessionId: string): boolean {
    const trimmedId = sessionId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('画布会话 ID 不能为空')
    }
    return this.sessionsRepo.deleteById(trimmedId)
  }

  public loadAgentEvents(canvasId: string): readonly StoredAgentEventInput[] {
    const trimmedId = canvasId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('canvasId 不能为空')
    }
    return this.agentEventsRepo.findBySessionId(trimmedId, DEFAULT_MAX_AGENT_EVENTS)
  }

  public saveAgentEvents(canvasId: string, rawPayload: unknown): readonly StoredAgentEventInput[] {
    const trimmedId = canvasId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('canvasId 不能为空')
    }
    if (!isPlainObject(rawPayload)) {
      throw new PersistenceValidationError('请求体必须是对象')
    }
    const events = parseAgentEventsPayload(rawPayload.events)
    this.dbManager.runInTransaction(() => {
      // 若前端先于会话列表同步写入 Agent 事件，自动补建空画布占位记录以满足外键约束
      if (this.sessionsRepo.findById(trimmedId) === null) {
        this.sessionsRepo.upsert({
          id: trimmedId,
          title: '未命名画布',
          updatedAt: 0,
          document: createEmptyCanvasDocument({ id: trimmedId, title: '未命名画布' }),
        })
      }
      this.agentEventsRepo.replaceSessionEvents(trimmedId, events, DEFAULT_MAX_AGENT_EVENTS)
    })
    return this.agentEventsRepo.findBySessionId(trimmedId, DEFAULT_MAX_AGENT_EVENTS)
  }

  public clearAgentEvents(canvasId: string): number {
    const trimmedId = canvasId.trim()
    if (trimmedId === '') {
      throw new PersistenceValidationError('canvasId 不能为空')
    }
    return this.agentEventsRepo.deleteBySessionId(trimmedId)
  }

  public getCacheStats(): LlmCacheStats {
    return this.llmCacheRepo.getStats()
  }

  public clearCache(): number {
    return this.llmCacheRepo.clearAll()
  }

  public close(): void {
    this.dbManager.close()
  }
}
