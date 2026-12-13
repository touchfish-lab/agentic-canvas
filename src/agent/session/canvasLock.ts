/**
 * 跨标签页 Agent 写入锁（localStorage lease）。
 *
 * 目标:同一画布同一时刻只允许一个标签页主动驱动 Agent 写 store。
 * 不做分布式强一致;用短 TTL + 心跳降低崩溃/多标签页冲突。
 */

import { createId } from '../../shared/id'

export const CANVAS_AGENT_LOCK_PREFIX = 'ac::canvas::agent-lock::v1::'
export const CANVAS_AGENT_LOCK_TTL_MS = 8_000
const TAB_OWNER_KEY = 'ac::canvas::agent-tab-owner::v1'

/** 同一标签页刷新后保持同一 owner,避免旧 lease 把自己锁住。 */
export function getTabOwner(storage: Storage = window.sessionStorage): string {
  try {
    const existing = storage.getItem(TAB_OWNER_KEY)
    if (existing !== null && existing !== '') return existing
    const owner = createId('tab')
    storage.setItem(TAB_OWNER_KEY, owner)
    return owner
  } catch {
    return createId('tab')
  }
}

interface LockPayload {
  readonly owner: string
  readonly expiresAt: number
}

export interface CanvasLockSnapshot {
  readonly owned: boolean
  readonly owner: string | null
  readonly expiresAt: number | null
}

function lockKey(canvasId: string): string {
  return `${CANVAS_AGENT_LOCK_PREFIX}${canvasId}`
}

function parsePayload(raw: string | null): LockPayload | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    if (typeof record.owner !== 'string' || typeof record.expiresAt !== 'number') return null
    return { owner: record.owner, expiresAt: record.expiresAt }
  } catch {
    return null
  }
}

export class CanvasAgentLock {
  readonly owner: string
  private readonly key: string
  private readonly storage: Storage
  private readonly now: () => number
  private readonly ttlMs: number

  constructor(
    canvasId: string,
    storage: Storage = window.localStorage,
    now: () => number = Date.now,
    ttlMs = CANVAS_AGENT_LOCK_TTL_MS,
    owner = createId('tab'),
  ) {
    this.owner = owner
    this.key = lockKey(canvasId)
    this.storage = storage
    this.now = now
    this.ttlMs = ttlMs
  }

  private read(): LockPayload | null {
    try {
      return parsePayload(this.storage.getItem(this.key))
    } catch {
      return null
    }
  }

  snapshot(): CanvasLockSnapshot {
    const current = this.read()
    const active = current !== null && current.expiresAt > this.now()
    return {
      owned: active && current.owner === this.owner,
      owner: active ? current.owner : null,
      expiresAt: active ? current.expiresAt : null,
    }
  }

  /** 抢占:无锁/过期/自己持有则成功。 */
  tryAcquire(): boolean {
    const current = this.read()
    if (current !== null && current.expiresAt > this.now() && current.owner !== this.owner) {
      return false
    }
    try {
      this.storage.setItem(
        this.key,
        JSON.stringify({ owner: this.owner, expiresAt: this.now() + this.ttlMs }),
      )
      return true
    } catch {
      // 隐私模式/配额:退化为本标签页可用,不阻塞主流程
      return true
    }
  }

  renew(): boolean {
    return this.tryAcquire()
  }

  release(): void {
    const current = this.read()
    if (current !== null && current.owner !== this.owner) return
    try {
      this.storage.removeItem(this.key)
    } catch {
      // 忽略存储移除异常
    }
  }
}
