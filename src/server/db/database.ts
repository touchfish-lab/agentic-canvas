/**
 * SQLite 数据库连接与迁移管理器（Node 内置 `node:sqlite`）。
 *
 * 职责：
 * - 统一管理数据库连接生命周期、WAL 日志模式与外键约束；
 * - 执行幂等 Schema 迁移（`schema_migrations` 版本追踪）；
 * - 提供嵌套安全的事务包装 `runInTransaction`，保证多表写入原子性。
 */

import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const DEFAULT_SQLITE_DB_REL_PATH = '.data/agentic-canvas.db'
export const CURRENT_DB_SCHEMA_VERSION = 2

export interface SqliteDatabaseOptions {
  /** 显式指定数据库文件路径或 `:memory:` */
  readonly dbPath?: string
  /** 环境变量映射（用于读取 `AGENTIC_DB_PATH`） */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** 可选时钟注入（测试确定性用） */
  readonly now?: () => number
}

interface SchemaMigration {
  readonly version: number
  readonly name: string
  readonly statements: readonly string[]
}

const initialSchema: SchemaMigration = {
  version: 1,
  name: 'initial_canvas_and_agent_schema',
  statements: [
    `CREATE TABLE IF NOT EXISTS canvas_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        document_json TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    `CREATE INDEX IF NOT EXISTS idx_canvas_sessions_updated_at
        ON canvas_sessions(updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS canvas_transactions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES canvas_sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        origin TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        episode TEXT NOT NULL,
        hlc TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    `CREATE INDEX IF NOT EXISTS idx_canvas_transactions_session_seq
        ON canvas_transactions(session_id, seq ASC)`,
    `CREATE INDEX IF NOT EXISTS idx_canvas_transactions_episode
        ON canvas_transactions(session_id, episode)`,
    `CREATE TABLE IF NOT EXISTS agent_session_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES canvas_sessions(id) ON DELETE CASCADE,
        turn_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        seq INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    `CREATE INDEX IF NOT EXISTS idx_agent_session_events_session_seq
        ON agent_session_events(session_id, seq ASC)`,
    `CREATE TABLE IF NOT EXISTS llm_cache (
        cache_key TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response_json TEXT NOT NULL,
        hit_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        expires_at INTEGER
      )`,
    `CREATE INDEX IF NOT EXISTS idx_llm_cache_provider_model
        ON llm_cache(provider, model)`,
  ],
}

// 副本与原画布保留相同的事件及事务 ID，唯一性只在画布内成立。
const scopedHistoryTables = ['canvas_transactions', 'agent_session_events']
const MIGRATIONS: readonly SchemaMigration[] = [
  initialSchema,
  {
    version: 2,
    name: 'scope_history_by_session',
    statements: scopedHistoryTables.flatMap((table) => {
      const ddl = initialSchema.statements.find((sql) =>
        sql.startsWith('CREATE TABLE IF NOT EXISTS ' + table + ' ('),
      )!
      return [
        `ALTER TABLE ${table} RENAME TO ${table}_v1`,
        ddl
          .replace('id TEXT PRIMARY KEY', 'id TEXT NOT NULL')
          .replace(/\)$/, ', PRIMARY KEY (session_id, id))'),
        `INSERT INTO ${table} SELECT * FROM ${table}_v1`,
        `DROP TABLE ${table}_v1`,
        ...initialSchema.statements.filter((sql) => sql.includes('ON ' + table + '(')),
      ]
    }),
  },
]

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function isInMemoryPath(path: string): boolean {
  return path === ':memory:' || path.startsWith('file::memory:')
}

/**
 * 解析 SQLite 数据库路径：显式参数 > `AGENTIC_DB_PATH` > 默认 `.data/agentic-canvas.db`。
 */
export function resolveSqliteDbPath(options: SqliteDatabaseOptions = {}): string {
  const explicit = nonEmpty(options.dbPath)
  const fromEnv = nonEmpty(options.env?.AGENTIC_DB_PATH)
  const raw = explicit ?? fromEnv ?? DEFAULT_SQLITE_DB_REL_PATH
  if (isInMemoryPath(raw)) {
    return raw
  }
  return resolve(process.cwd(), raw)
}

/**
 * 面向对象 SQLite 连接与迁移管理器。
 */
export class SqliteDatabaseManager {
  private readonly dbPath: string
  private readonly now: () => number
  private db: DatabaseSync | null = null
  private transactionDepth = 0

  constructor(options: SqliteDatabaseOptions = {}) {
    this.dbPath = resolveSqliteDbPath(options)
    this.now = options.now ?? (() => Date.now())
    this.openAndMigrate()
  }

  private openAndMigrate(): void {
    if (!isInMemoryPath(this.dbPath)) {
      mkdirSync(dirname(this.dbPath), { recursive: true })
    }
    const connection = new DatabaseSync(this.dbPath, {
      enableForeignKeyConstraints: true,
    })
    connection.exec('PRAGMA foreign_keys = ON;')
    connection.exec('PRAGMA busy_timeout = 5000;')
    if (!isInMemoryPath(this.dbPath)) {
      connection.exec('PRAGMA journal_mode = WAL;')
      connection.exec('PRAGMA synchronous = NORMAL;')
    }
    this.db = connection
    this.applyMigrations()
  }

  private applyMigrations(): void {
    const conn = this.getConnection()
    conn.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )`)

    const existingRows = conn.prepare('SELECT version FROM schema_migrations').all() as Array<{
      version: number
    }>
    const applied = new Set(existingRows.map((row) => row.version))
    const insertMigration = conn.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    )

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue
      this.runInTransaction((txConn) => {
        for (const sql of migration.statements) {
          txConn.exec(sql)
        }
        insertMigration.run(migration.version, migration.name, this.now())
      })
    }
  }

  /** 获取底层 `DatabaseSync` 连接；连接已关闭时抛出明确错误。 */
  public getConnection(): DatabaseSync {
    if (this.db === null) {
      throw new Error('SQLite 数据库连接已关闭')
    }
    return this.db
  }

  /** 返回当前打开的数据库路径（或 `:memory:`）。 */
  public getDbPath(): string {
    return this.dbPath
  }

  /** 返回已应用的最高 Schema 版本号。 */
  public getSchemaVersion(): number {
    const row = this.getConnection()
      .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
      .get() as { version: number } | undefined
    return row?.version ?? 0
  }

  /** 判断数据库连接是否已关闭。 */
  public isClosed(): boolean {
    return this.db === null
  }

  /**
   * 在事务中执行同步操作；支持通过 SAVEPOINT 嵌套调用。
   */
  public runInTransaction<T>(work: (db: DatabaseSync) => T): T {
    const conn = this.getConnection()
    const isOuter = this.transactionDepth === 0
    const savepointName = `sp_${this.transactionDepth}`
    if (isOuter) {
      conn.exec('BEGIN IMMEDIATE')
    } else {
      conn.exec(`SAVEPOINT ${savepointName}`)
    }
    this.transactionDepth += 1
    try {
      const result = work(conn)
      if (isOuter) {
        conn.exec('COMMIT')
      } else {
        conn.exec(`RELEASE SAVEPOINT ${savepointName}`)
      }
      return result
    } catch (error) {
      try {
        if (isOuter) {
          conn.exec('ROLLBACK')
        } else {
          conn.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`)
          conn.exec(`RELEASE SAVEPOINT ${savepointName}`)
        }
      } catch {
        // 回滚失败时不掩盖原始业务异常
      }
      throw error
    } finally {
      this.transactionDepth -= 1
    }
  }

  /** 关闭数据库连接（幂等）。 */
  public close(): void {
    if (this.db === null) return
    this.db.close()
    this.db = null
  }
}
