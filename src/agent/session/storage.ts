/** AgentSession 的 localStorage 持久化:按 canvasId 分键,只保存一条 append-only 日志。 */

import { HARNESS_STOP_REASONS } from '../harness/types'
import type { AgentSessionEvent } from './types'

export const AGENT_SESSION_STORAGE_PREFIX = 'ac::agent::session::v1::'
const MAX_EVENTS = 1000

export function agentSessionStorageKey(canvasId: string): string {
  return `${AGENT_SESSION_STORAGE_PREFIX}${canvasId}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isElementIdList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string' && id.trim() !== '')
}

function isToolCall(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    typeof value.callId === 'string' && typeof value.toolName === 'string' && isRecord(value.input)
  )
}

/**
 * 逐 kind 校验 payload。
 *
 * 只校验 id/turnId/kind/at 是不够的:缺 result 的 tool-result 会让 buildSessionHistory 抛
 * TypeError,坏数据会让该画布每一轮都失败,所以宁可在加载时丢弃。
 */
function isEvent(value: unknown): value is AgentSessionEvent {
  if (!isRecord(value)) return false
  if (
    typeof value.id !== 'string' ||
    typeof value.turnId !== 'string' ||
    typeof value.kind !== 'string' ||
    typeof value.at !== 'number'
  ) {
    return false
  }
  switch (value.kind) {
    case 'user':
      return (
        typeof value.text === 'string' &&
        (value.mentionedIds === undefined || isElementIdList(value.mentionedIds)) &&
        (value.images === undefined ||
          (Array.isArray(value.images) &&
            value.images.every(
              (image) =>
                isRecord(image) &&
                typeof image.mediaType === 'string' &&
                typeof image.data === 'string' &&
                image.data.length > 0,
            )))
      )
    case 'thinking':
      return (
        typeof value.text === 'string' &&
        (value.durationMs === undefined || typeof value.durationMs === 'number')
      )
    case 'assistant':
      return typeof value.text === 'string'
    case 'canvas':
      return (value.action === 'undo' || value.action === 'redo') && typeof value.text === 'string'
    case 'tool-call':
      return isToolCall(value.call) && typeof value.episode === 'string'
    case 'tool-result':
      return (
        isToolCall(value.call) && isRecord(value.result) && typeof value.result.ok === 'boolean'
      )
    case 'error':
      return (
        typeof value.message === 'string' &&
        typeof value.retryable === 'boolean' &&
        (value.appliedTransactions === undefined ||
          (typeof value.appliedTransactions === 'number' &&
            Number.isSafeInteger(value.appliedTransactions) &&
            value.appliedTransactions >= 0))
      )
    case 'episode':
      return typeof value.episode === 'string'
    case 'selection':
      return isElementIdList(value.selectedIds)
    case 'context':
      return typeof value.text === 'string'
    case 'request':
      return typeof value.provider === 'string' && typeof value.model === 'string'
    case 'compaction-start':
    case 'compaction-end':
      return typeof value.compactionId === 'string'
    case 'compaction':
      return (
        typeof value.summary === 'string' &&
        Number.isFinite(value.compactedMessages) &&
        Array.isArray(value.shadowedEventIds)
      )
    case 'turn':
      if (
        value.stopReason !== undefined &&
        !HARNESS_STOP_REASONS.some((reason) => reason === value.stopReason)
      )
        return false
      return (
        value.status === 'finished' ||
        value.status === 'failed' ||
        value.status === 'aborted' ||
        value.status === 'interrupted'
      )
    default:
      return false
  }
}

export function filterValidSessionEvents(raw: unknown): AgentSessionEvent[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isEvent).slice(-MAX_EVENTS)
}

export function loadSessionEvents(canvasId: string, storage: Storage): AgentSessionEvent[] {
  try {
    const raw = storage.getItem(agentSessionStorageKey(canvasId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return filterValidSessionEvents(parsed)
  } catch {
    return []
  }
}

/** 返回是否真的写入成功:失败时调用方应保留 dirty,以便下一次重试。 */
export function saveSessionEvents(
  canvasId: string,
  events: readonly AgentSessionEvent[],
  storage: Storage,
): boolean {
  try {
    storage.setItem(agentSessionStorageKey(canvasId), JSON.stringify(events.slice(-MAX_EVENTS)))
    return true
  } catch {
    // 配额/隐私模式:不影响当前 turn,但要如实告诉调用方没写进去
    return false
  }
}

export function clearSessionEvents(canvasId: string, storage: Storage): void {
  try {
    storage.removeItem(agentSessionStorageKey(canvasId))
  } catch {
    // 忽略
  }
}
