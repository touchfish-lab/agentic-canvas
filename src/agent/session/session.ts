/** AgentSession:单一 append-only 事件源;UI/上下文从 events 派生。 */

import { loadSessionEvents, saveSessionEvents, clearSessionEvents } from './storage'
import { migrateLegacyThread } from './migrate'
import type { AgentSessionEvent, AgentSessionEventInput } from './types'

let seq = 0

function nextEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  seq += 1
  return `event-${Date.now()}-${seq}`
}

export class AgentSession {
  private readonly items: AgentSessionEvent[]
  private readonly canvasId: string
  private readonly storage: Storage
  private dirty = false

  constructor(canvasId: string, storage: Storage = window.localStorage) {
    this.canvasId = canvasId
    this.storage = storage
    this.items = loadSessionEvents(canvasId, storage)
    if (this.items.length === 0) {
      const legacy = migrateLegacyThread(canvasId, storage)
      if (legacy.length > 0) {
        for (const input of legacy) {
          this.append(input)
        }
        this.flush()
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
    if (this.items.length > 1000) {
      this.items.splice(0, this.items.length - 1000)
    }
    this.dirty = true
    return event
  }

  events(): readonly AgentSessionEvent[] {
    return [...this.items]
  }

  /** 一轮结束后批量写一次,避免每个 delta 同步写 localStorage。 */
  flush(): void {
    if (!this.dirty) return
    saveSessionEvents(this.canvasId, this.items, this.storage)
    this.dirty = false
  }

  clear(): void {
    this.items.length = 0
    this.dirty = false
    clearSessionEvents(this.canvasId, this.storage)
  }
}
