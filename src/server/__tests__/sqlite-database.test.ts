import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CURRENT_DB_SCHEMA_VERSION,
  SqliteDatabaseManager,
  resolveSqliteDbPath,
} from '../db/database.js'

const tempDirs: string[] = []

function createTempDbPath(fileName = 'test.db'): string {
  const dir = mkdtempSync(join(tmpdir(), 'ac-sqlite-'))
  tempDirs.push(dir)
  return join(dir, fileName)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('SqliteDatabaseManager', () => {
  it('支持内存库初始化、幂等迁移与所有核心业务表创建', () => {
    const manager = new SqliteDatabaseManager({ dbPath: ':memory:' })
    expect(manager.getDbPath()).toBe(':memory:')
    expect(manager.getSchemaVersion()).toBe(CURRENT_DB_SCHEMA_VERSION)
    expect(manager.isClosed()).toBe(false)

    const tables = manager
      .getConnection()
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>

    expect(tables.map((t) => t.name)).toEqual([
      'agent_session_events',
      'canvas_sessions',
      'canvas_transactions',
      'llm_cache',
      'runtime_settings',
      'schema_migrations',
    ])

    const diag = manager.getEngineDiagnostics()
    expect(diag.storageMode).toBe('memory')
    expect(diag.displayPath).toBe(':memory:')
    expect(diag.foreignKeys).toBe(true)
    expect(diag.fileSizeBytes).toBeNull()

    manager.close()
    expect(manager.isClosed()).toBe(true)
    expect(() => manager.getConnection()).toThrow('SQLite 数据库连接已关闭')
  })

  it('磁盘文件数据库重复打开具备幂等性，且正确启用外键约束', () => {
    const dbPath = createTempDbPath('nested/agentic.db')
    const first = new SqliteDatabaseManager({ dbPath })
    expect(existsSync(dbPath)).toBe(true)
    expect(first.getSchemaVersion()).toBe(CURRENT_DB_SCHEMA_VERSION)

    const fkRow = first.getConnection().prepare('PRAGMA foreign_keys').get() as {
      foreign_keys: number
    }
    expect(fkRow.foreign_keys).toBe(1)
    const diskDiag = first.getEngineDiagnostics()
    expect(diskDiag.storageMode).toBe('disk')
    expect(diskDiag.journalMode).toBe('wal')
    expect(diskDiag.fileSizeBytes).toBeGreaterThan(0)
    first.close()

    const second = new SqliteDatabaseManager({ dbPath })
    expect(second.getSchemaVersion()).toBe(CURRENT_DB_SCHEMA_VERSION)
    second.close()
  })

  it('runInTransaction 在异常时自动回滚，支持嵌套 SAVEPOINT 回滚', () => {
    const manager = new SqliteDatabaseManager({ dbPath: ':memory:' })
    const conn = manager.getConnection()

    expect(() =>
      manager.runInTransaction((tx) => {
        tx.prepare(
          'INSERT INTO canvas_sessions (id, title, document_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run('s-rollback', '回滚画布', '{}', 1, 100, 100)
        throw new Error('模拟中断')
      }),
    ).toThrow('模拟中断')

    const countAfterOuterRollback = conn
      .prepare('SELECT COUNT(*) AS cnt FROM canvas_sessions')
      .get() as { cnt: number }
    expect(countAfterOuterRollback.cnt).toBe(0)

    manager.runInTransaction((outer) => {
      outer
        .prepare(
          'INSERT INTO canvas_sessions (id, title, document_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('s-outer', '外层保留', '{}', 1, 100, 100)

      expect(() =>
        manager.runInTransaction((inner) => {
          inner
            .prepare(
              'INSERT INTO canvas_sessions (id, title, document_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run('s-inner', '内层回滚', '{}', 0, 100, 100)
          throw new Error('内层失败')
        }),
      ).toThrow('内层失败')
    })

    const rows = conn.prepare('SELECT id FROM canvas_sessions ORDER BY id').all() as Array<{
      id: string
    }>
    expect(rows.map((r) => r.id)).toEqual(['s-outer'])
    manager.close()
  })

  it('resolveSqliteDbPath 遵守显式参数 > 环境变量 > 默认路径优先级', () => {
    expect(
      resolveSqliteDbPath({
        dbPath: ':memory:',
        env: { AGENTIC_DB_PATH: '.data/env.db' },
      }),
    ).toBe(':memory:')
    expect(
      resolveSqliteDbPath({
        env: { AGENTIC_DB_PATH: '.data/custom.db' },
      }).endsWith('/.data/custom.db'),
    ).toBe(true)
    expect(resolveSqliteDbPath().endsWith('/.data/agentic-canvas.db')).toBe(true)
  })
})
