/** 本地 per-canvas loop memory:先做记录持久化,压缩/摘要后续接入。 */

import type { LoopMemory, LoopMemoryRecord } from './types'

const MEMORY_PREFIX = 'ac::agent::memory::v1::'
const MAX_RECORDS = 500

function storageKey(canvasId: string): string {
  return `${MEMORY_PREFIX}${canvasId}`
}

function isRecord(value: unknown): value is LoopMemoryRecord {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.kind === 'string' &&
    typeof record.turnId === 'string' &&
    typeof record.at === 'number'
  )
}

export class LocalLoopMemory implements LoopMemory {
  private readonly key: string
  private readonly storage: Storage
  private items: LoopMemoryRecord[]

  constructor(canvasId: string, storage: Storage = window.localStorage) {
    this.key = storageKey(canvasId)
    this.storage = storage
    this.items = this.load()
  }

  private load(): LoopMemoryRecord[] {
    try {
      const raw = this.storage.getItem(this.key)
      if (!raw) return []
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter(isRecord).slice(-MAX_RECORDS)
    } catch {
      return []
    }
  }

  private persist(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.items.slice(-MAX_RECORDS)))
    } catch {
      // 本地存储失败不影响当前 turn
    }
  }

  append(record: LoopMemoryRecord): void {
    this.items.push(record)
    if (this.items.length > MAX_RECORDS) {
      this.items = this.items.slice(-MAX_RECORDS)
    }
    this.persist()
  }

  records(): readonly LoopMemoryRecord[] {
    return [...this.items]
  }

  clear(): void {
    this.items = []
    try {
      this.storage.removeItem(this.key)
    } catch {
      // 忽略存储失败
    }
  }
}
