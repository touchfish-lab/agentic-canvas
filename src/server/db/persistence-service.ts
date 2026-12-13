/**
 * SQLite 持久化领域服务门面（OOP Facade）。
 *
 * 职责：
 * - 统一协调 `CanvasSessionRepository`、`TransactionRepository`、`AgentEventRepository`、`LlmCacheRepository` 与 `RuntimeSettingsRepository`；
 * - 通过 `PersistencePayloadValidator` 在入库边界校验 `CanvasDocument` 结构不变量（含 connector 悬空引用检查）与 `AttributedTransaction` 合法性；
 * - 对外提供多画布状态同步、Agent 事件持久化、SQLite 引擎诊断、多表关联会话统计与运行时 LLM 缓存管理方法。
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
import {
  SqliteDatabaseManager,
  type SqliteDatabaseOptions,
  type SqliteEngineDiagnostics,
} from './database.js'
import {
  AgentEventRepository,
  CanvasSessionRepository,
  DEFAULT_MAX_AGENT_EVENTS,
  DEFAULT_MAX_LLM_CACHE_ENTRIES,
  DEFAULT_MAX_SESSION_TRANSACTIONS,
  LlmCacheRepository,
  RuntimeSettingsRepository,
  TransactionRepository,
  type CanvasSessionDiagnosticSummary,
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
}

export interface PersistedSessionsState {
  readonly sessions: readonly PersistedCanvasSession[]
  readonly activeId: string | null
}

export interface DatabaseCacheSummary {
  readonly enabled: boolean
  readonly entryCount: number
  readonly expiredCount: number
  readonly maxEntries: number
  readonly totalHits: number
  readonly totalMisses: number
  readonly hitRate: number | null
  readonly totalBytes: number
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
  readonly engine: SqliteEngineDiagnostics
  readonly cache: DatabaseCacheSummary
  readonly sessionSummaries: readonly CanvasSessionDiagnosticSummary[]
}

export interface PersistenceServiceOptions extends SqliteDatabaseOptions {
  /** 可选注入既有数据库连接管理器（依赖注入支持） */
  readonly dbManager?: SqliteDatabaseManager
  /** 未显式写入运行时配置时的 LLM 缓存默认开关状态 */
  readonly defaultLlmCacheEnabled?: boolean
}

const VALID_ELEMENT_TYPES = new Set(['text', 'shape', 'image', 'connector', 'scene'])
const SETTING_KEY_CACHE_ENABLED = 'llm_cache_enabled'
const SETTING_KEY_CACHE_REQ_HITS = 'llm_cache_req_hits'
const SETTING_KEY_CACHE_REQ_MISSES = 'llm_cache_req_misses'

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
 * 持久化入库边界校验器：集中封装画布文档结构不变量、归因事务与会话事件格式校验。
 */
export class PersistencePayloadValidator {
  public static validateCanvasDocument(value: unknown): asserts value is CanvasDocument {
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
        throw new PersistenceValidationError(
          `画布元素 ${key} 的类型 ${String(rawElement.type)} 非法`,
        )
      }
      if (!isFinitePoint(rawElement.position) || !isFiniteSize(rawElement.size)) {
        throw new PersistenceValidationError(`画布元素 ${key} 的坐标或尺寸无效`)
      }
      if (rawElement.type === 'connector') {
        const fromId = rawElement.fromId
        const toId = rawElement.toId
        if (
          typeof fromId !== 'string' ||
          typeof toId !== 'string' ||
          fromId === '' ||
          toId === ''
        ) {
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

  public static parseSessionPayload(raw: unknown, expectedId?: string): PersistedCanvasSession {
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
    PersistencePayloadValidator.validateCanvasDocument(raw.document)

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
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : Date.now()

    return {
      id,
      title: raw.title,
      document: raw.document as CanvasDocument & { elements: Record<string, CanvasElement> },
      transactions: transactions.slice(-DEFAULT_MAX_SESSION_TRANSACTIONS),
      updatedAt,
    }
  }

  public static parseAgentEventsPayload(rawEvents: unknown): StoredAgentEventInput[] {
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
}

/**
 * 在服务端持久化边界校验画布文档与结构不变量（防止脏数据写入 SQLite）。
 */
export function assertValidCanvasDocument(value: unknown): asserts value is CanvasDocument {
  PersistencePayloadValidator.validateCanvasDocument(value)
}

/**
 * 解析环境变量与运行环境下的默认 LLM 缓存开关：
 * - 显式传入 `ENABLE_LLM_CACHE=1` / `0` 时严格遵从；
 * - 未显式指定时，在非测试环境（非 Vitest 且 `NODE_ENV !== 'test'`）默认开启。
 */
export function resolveDefaultLlmCacheEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const raw = env.ENABLE_LLM_CACHE?.trim()
  if (raw === '1' || raw === 'true') return true
  if (raw === '0' || raw === 'false') return false
  const isTestEnv =
    env.VITEST === 'true' || process.env.VITEST === 'true' || env.NODE_ENV === 'test'
  return !isTestEnv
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
  private readonly runtimeSettingsRepo: RuntimeSettingsRepository
  private readonly defaultLlmCacheEnabled: boolean

  constructor(options: PersistenceServiceOptions = {}) {
    this.dbManager = options.dbManager ?? new SqliteDatabaseManager(options)
    this.sessionsRepo = new CanvasSessionRepository(this.dbManager)
    this.transactionsRepo = new TransactionRepository(this.dbManager)
    this.agentEventsRepo = new AgentEventRepository(this.dbManager)
    this.llmCacheRepo = new LlmCacheRepository(this.dbManager)
    this.runtimeSettingsRepo = new RuntimeSettingsRepository(this.dbManager)
    this.defaultLlmCacheEnabled =
      options.defaultLlmCacheEnabled ?? resolveDefaultLlmCacheEnabled(options.env)
  }

  public getLlmCacheRepository(): LlmCacheRepository {
    return this.llmCacheRepo
  }

  public isLlmCacheEnabled(): boolean {
    const stored = this.runtimeSettingsRepo.getJson<boolean>(SETTING_KEY_CACHE_ENABLED)
    return typeof stored === 'boolean' ? stored : this.defaultLlmCacheEnabled
  }

  public setLlmCacheEnabled(enabled: boolean): DatabaseCacheSummary {
    this.runtimeSettingsRepo.setJson<boolean>(SETTING_KEY_CACHE_ENABLED, enabled)
    return this.getCacheSummary()
  }

  public recordLlmCacheRequest(hit: boolean): void {
    const key = hit ? SETTING_KEY_CACHE_REQ_HITS : SETTING_KEY_CACHE_REQ_MISSES
    this.dbManager.runInTransaction(() => {
      const current = this.runtimeSettingsRepo.getJson<number>(key)
      const safe = typeof current === 'number' && Number.isFinite(current) ? current : 0
      this.runtimeSettingsRepo.setJson<number>(key, safe + 1)
    })
  }

  public getCacheSummary(nowMs: number = Date.now()): DatabaseCacheSummary {
    const detailed = this.llmCacheRepo.getDetailedStats(nowMs, DEFAULT_MAX_LLM_CACHE_ENTRIES)
    const recordedHits = this.runtimeSettingsRepo.getJson<number>(SETTING_KEY_CACHE_REQ_HITS) ?? 0
    const totalMisses = this.runtimeSettingsRepo.getJson<number>(SETTING_KEY_CACHE_REQ_MISSES) ?? 0
    const totalHits = Math.max(detailed.totalHits, recordedHits)
    const totalRequests = totalHits + totalMisses
    return {
      enabled: this.isLlmCacheEnabled(),
      entryCount: detailed.entryCount,
      expiredCount: detailed.expiredCount,
      maxEntries: detailed.maxEntries,
      totalHits,
      totalMisses,
      hitRate: totalRequests > 0 ? totalHits / totalRequests : null,
      totalBytes: detailed.totalBytes,
    }
  }

  public getHealth(): DatabaseHealthSummary {
    const cache = this.getCacheSummary()
    return {
      ok: true,
      dbPath: this.dbManager.getDbPath(),
      schemaVersion: this.dbManager.getSchemaVersion(),
      counts: {
        sessions: this.sessionsRepo.count(),
        transactions: this.transactionsRepo.count(),
        agentEvents: this.agentEventsRepo.count(),
        llmCacheEntries: cache.entryCount,
        llmCacheHits: cache.totalHits,
      },
      engine: this.dbManager.getEngineDiagnostics(),
      cache,
      sessionSummaries: this.sessionsRepo.listSessionDiagnostics(20),
    }
  }

  public loadSessionsState(): PersistedSessionsState {
    const sessionRows = this.sessionsRepo.findAll()
    const sessions: PersistedCanvasSession[] = sessionRows.map((row) => ({
      id: row.id,
      title: row.title,
      document: row.document,
      transactions: this.transactionsRepo.findBySessionId(row.id, DEFAULT_MAX_SESSION_TRANSACTIONS),
      updatedAt: row.updatedAt,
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
    const parsedSessions = rawPayload.sessions.map((item) =>
      PersistencePayloadValidator.parseSessionPayload(item),
    )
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
    const parsed = PersistencePayloadValidator.parseSessionPayload(rawPayload, trimmedId)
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

  public clearAllSessions(): number {
    return this.sessionsRepo.clearAll()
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
    const events = PersistencePayloadValidator.parseAgentEventsPayload(rawPayload.events)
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

  public purgeExpiredCache(nowMs: number = Date.now()): number {
    return this.llmCacheRepo.purgeExpired(nowMs)
  }

  public clearCache(): number {
    return this.dbManager.runInTransaction(() => {
      const cleared = this.llmCacheRepo.clearAll()
      this.runtimeSettingsRepo.deleteById(SETTING_KEY_CACHE_REQ_HITS)
      this.runtimeSettingsRepo.deleteById(SETTING_KEY_CACHE_REQ_MISSES)
      return cleared
    })
  }

  public close(): void {
    this.dbManager.close()
  }
}
