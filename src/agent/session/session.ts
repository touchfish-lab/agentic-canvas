/** AgentSession:单一 append-only 事件源;UI/上下文从 events 派生。 */

import { loadSessionEvents, saveSessionEvents, clearSessionEvents } from './storage'
import { clearLegacyThread, migrateLegacyThread } from './migrate'
import type { AgentSessionEvent, AgentSessionEventInput } from './types'

let seq = 0

/** localStorage 有限:只保留最近若干份 context 全文,更早的只留 hash/元数据。 */
const MAX_CONTEXT_TEXT_SNAPSHOTS = 20

function nextEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  seq += 1
  return `event-${Date.now()}-${seq}`
}

function isSurfaceEventKind(kind: AgentSessionEvent['kind']): boolean {
  return (
    kind === 'user' ||
    kind === 'assistant' ||
    kind === 'tool-call' ||
    kind === 'tool-result' ||
    kind === 'canvas' ||
    kind === 'compaction'
  )
}

export interface AgentSessionPersistenceHooks {
  readonly onFlush?: (canvasId: string, events: readonly AgentSessionEvent[]) => void
  readonly onClear?: (canvasId: string) => void
}

export class AgentSession {
  private readonly items: AgentSessionEvent[]
  private surfaceIds: string[] = []
  private readonly canvasId: string
  private readonly storage: Storage
  private dirty = false
  private hooks?: AgentSessionPersistenceHooks

  constructor(canvasId: string, storage: Storage = window.localStorage) {
    this.canvasId = canvasId
    this.storage = storage
    this.items = loadSessionEvents(canvasId, storage)
    this.rebuildSurface()
    if (this.items.length === 0) {
      const legacy = migrateLegacyThread(canvasId, storage)
      if (legacy.length > 0) {
        for (const input of legacy) {
          this.append(input)
        }
        this.flush()
        // 新数据确实写进 localStorage 后才删除旧键
        if (!this.dirty) clearLegacyThread(canvasId, storage)
      }
    }
  }

  append(input: AgentSessionEventInput): AgentSessionEvent {
    const event = {
      ...input,
      id: nextEventId(),
      at: Date.now(),
    } as AgentSessionEvent
    this.items.push(event)
    this.trimToTurnBoundary()
    if (event.kind === 'context') {
      // 保留最近 20 份完整 system context;旧事件仍保留 hash/selected/elementCount 供审计
      let seen = 0
      for (let index = this.items.length - 1; index >= 0; index -= 1) {
        const item = this.items[index]
        if (item.kind !== 'context' || item.text === '') continue
        seen += 1
        if (seen > MAX_CONTEXT_TEXT_SNAPSHOTS) {
          this.items[index] = { ...item, text: '' }
        }
      }
    }
    this.dirty = true
    this.rebuildSurface()
    return event
  }

  events(): readonly AgentSessionEvent[] {
    return [...this.items]
  }

  /**
   * 事件上限 1000;优先从某个 user 事件(新 turn 起点)截断,
   * 避免历史从 tool-call 中间开始,provider 侧出现孤立 tool 消息。
   */
  private trimToTurnBoundary(): void {
    if (this.items.length <= 1000) return
    const excess = this.items.length - 1000
    let cut = excess
    while (cut < this.items.length) {
      if (this.items[cut]?.kind === 'user') break
      cut += 1
    }
    if (cut >= this.items.length) cut = excess
    this.items.splice(0, cut)
  }

  /** 当前 model-visible surface;compaction 已 shadow 的旧节点不在这里。 */
  surfaceEvents(): readonly AgentSessionEvent[] {
    const byId = new Map(this.items.map((event) => [event.id, event]))
    return this.surfaceIds
      .map((id) => byId.get(id))
      .filter((event): event is AgentSessionEvent => event !== undefined)
  }

  private rebuildSurface(): void {
    let surface: string[] = []
    for (const event of this.items) {
      if (event.kind === 'compaction') {
        const shadowed = new Set(event.shadowedEventIds ?? [])
        const insertAt = surface.findIndex((id) => shadowed.has(id))
        const kept = surface.filter((id) => !shadowed.has(id))
        const index = insertAt >= 0 ? Math.min(insertAt, kept.length) : kept.length
        kept.splice(index, 0, event.id)
        surface = kept
      } else if (isSurfaceEventKind(event.kind)) {
        surface.push(event.id)
      }
    }
    this.surfaceIds = surface
  }

  /**
   * 载入后把没有 turn 收尾的 open turn 写成 interrupted。
   * 只在单标签页恢复语义下调用;多标签页互斥仍待补。
   */
  recoverInterruptedTurns(): void {
    const closed = new Set(
      this.items.filter((event) => event.kind === 'turn').map((event) => event.turnId),
    )
    const open = new Set<string>()
    for (const event of this.items) {
      if (event.kind === 'turn' || closed.has(event.turnId)) continue
      if (
        event.kind === 'user' ||
        event.kind === 'assistant' ||
        event.kind === 'tool-call' ||
        event.kind === 'tool-result' ||
        event.kind === 'error' ||
        event.kind === 'episode' ||
        event.kind === 'selection' ||
        event.kind === 'context' ||
        event.kind === 'request'
      ) {
        open.add(event.turnId)
      }
    }
    if (open.size === 0) return
    for (const turnId of open) {
      this.append({ kind: 'turn', turnId, status: 'interrupted' })
    }
    this.flush()
  }

  /** 绑定远端持久化钩子（如 SQLite 同步）。 */
  setPersistenceHooks(hooks?: AgentSessionPersistenceHooks): void {
    this.hooks = hooks
  }

  /**
   * 仅当本地会话尚无事件时从远端数据库恢复事件并回写本地缓存。
   * 返回是否发生了恢复。
   */
  hydrateRemoteEvents(remoteEvents: readonly AgentSessionEvent[]): boolean {
    if (this.items.length > 0 || remoteEvents.length === 0) return false
    this.items.push(...remoteEvents)
    this.trimToTurnBoundary()
    this.rebuildSurface()
    saveSessionEvents(this.canvasId, this.items, this.storage)
    this.dirty = false
    return true
  }

  /** 一轮结束后批量写一次,避免每个 delta 同步写 localStorage。 */
  flush(): void {
    if (!this.dirty) return
    if (saveSessionEvents(this.canvasId, this.items, this.storage)) {
      this.dirty = false
      this.hooks?.onFlush?.(this.canvasId, this.items)
    }
  }

  clear(): void {
    this.items.length = 0
    this.surfaceIds = []
    this.dirty = false
    clearSessionEvents(this.canvasId, this.storage)
    this.hooks?.onClear?.(this.canvasId)
  }
}
