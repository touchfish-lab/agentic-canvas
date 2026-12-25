/** AgentSession 的 localStorage 持久化:按 canvasId 分键,只保存一条 append-only 日志。 */

import { HARNESS_STOP_REASONS } from '../harness/types'
import type { AgentHistoryThinkingBlock } from '../../shared/agent-runtime'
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

function isThinkingBlock(value: unknown): value is AgentHistoryThinkingBlock {
  if (!isRecord(value)) return false
  if (value.type === 'thinking') {
    return typeof value.thinking === 'string' && typeof value.signature === 'string'
  }
  if (value.type === 'redacted_thinking') {
    return typeof value.data === 'string'
  }
  return false
}

function isThinkingBlockList(value: unknown): value is readonly AgentHistoryThinkingBlock[] {
  return Array.isArray(value) && value.every(isThinkingBlock)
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
        (value.isSteer === undefined || value.isSteer === true) &&
        (value.writeMode === undefined ||
          value.writeMode === 'edit' ||
          value.writeMode === 'ask') &&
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
        (value.durationMs === undefined || typeof value.durationMs === 'number') &&
        (value.toolCallIds === undefined || isElementIdList(value.toolCallIds)) &&
        (value.signature === undefined || typeof value.signature === 'string') &&
        (value.thinkingBlocks === undefined || isThinkingBlockList(value.thinkingBlocks))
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

function isPrimaryUserEvent(event: AgentSessionEvent | undefined): boolean {
  return event?.kind === 'user' && event.isSteer !== true
}

/**
 * 裁剪剩余片段尾部时定位安全切点，保证不切断任何 tool-call 与 tool-result 的配对关系，
 * 也不留下前导孤立 tool-result。
 */
function trimTailPreservingToolPairs(
  slice: readonly AgentSessionEvent[],
  maxLength: number,
): AgentSessionEvent[] {
  if (maxLength <= 0) return []
  if (slice.length <= maxLength) return [...slice]

  const minCut = slice.length - maxLength
  // 标记被成对 tool-call .. tool-result 跨越的不可切分下标（(callIdx, resultIdx] 内均不可作为切点）
  const latestCallIndex = new Map<string, number>()
  const blocked = new Uint8Array(slice.length + 1)
  for (let i = 0; i < slice.length; i += 1) {
    const event = slice[i]!
    if (event.kind === 'tool-call') {
      latestCallIndex.set(event.call.callId, i)
    } else if (event.kind === 'tool-result') {
      const callIdx = latestCallIndex.get(event.call.callId)
      if (callIdx !== undefined && callIdx < i) {
        for (let k = callIdx + 1; k <= i; k += 1) {
          blocked[k] = 1
        }
      }
    }
  }

  for (let cut = minCut; cut < slice.length; cut += 1) {
    if (blocked[cut] === 0 && slice[cut]?.kind !== 'tool-result') {
      return slice.slice(cut)
    }
  }

  // 全部剩余内容都在最后一个未闭合或超大工具区间内：剔除无前置 tool-call 的孤立 tool-result
  const rawTail = slice.slice(minCut)
  const seenCalls = new Set<string>()
  const cleaned: AgentSessionEvent[] = []
  for (const event of rawTail) {
    if (event.kind === 'tool-call') {
      seenCalls.add(event.call.callId)
      cleaned.push(event)
    } else if (event.kind === 'tool-result') {
      if (seenCalls.has(event.call.callId)) cleaned.push(event)
    } else {
      cleaned.push(event)
    }
  }
  return cleaned
}

/**
 * 将事件列表按安全轮次边界裁剪到上限以内：
 * 1. 仅认非 steer 的 user 事件为轮次起点；
 * 2. 单轮超限时保留当前指令的 user 与首条 selection，再从最旧完整步骤裁剪；
 * 3. 绝不切断 tool-call 与 tool-result 的配对，绝不产生前导孤立 tool-result。
 */
export function trimSessionEventsToLimit(
  events: readonly AgentSessionEvent[],
  maxEvents: number = MAX_EVENTS,
): AgentSessionEvent[] {
  if (events.length <= maxEvents) return [...events]
  if (maxEvents <= 0) return []

  const excess = events.length - maxEvents
  for (let cut = excess; cut < events.length; cut += 1) {
    if (isPrimaryUserEvent(events[cut])) {
      return events.slice(cut)
    }
  }

  // 单轮超限：找到最后一个非 steer 的 user 起点
  let lastTurnStart = -1
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (isPrimaryUserEvent(events[index])) {
      lastTurnStart = index
      break
    }
  }

  if (lastTurnStart < 0) {
    return trimTailPreservingToolPairs(events, maxEvents)
  }

  const primaryUser = events[lastTurnStart]!
  const header: AgentSessionEvent[] = [primaryUser]
  let firstSelectionIndex = -1
  if (maxEvents >= 2) {
    for (let index = lastTurnStart + 1; index < events.length; index += 1) {
      const candidate = events[index]!
      if (candidate.kind === 'selection' && candidate.turnId === primaryUser.turnId) {
        header.push(candidate)
        firstSelectionIndex = index
        break
      }
    }
  }

  const rest: AgentSessionEvent[] = []
  for (let index = lastTurnStart + 1; index < events.length; index += 1) {
    if (index === firstSelectionIndex) continue
    rest.push(events[index]!)
  }

  const tail = trimTailPreservingToolPairs(rest, maxEvents - header.length)
  return [...header, ...tail]
}

export function filterValidSessionEvents(raw: unknown): AgentSessionEvent[] {
  if (!Array.isArray(raw)) return []
  return trimSessionEventsToLimit(raw.filter(isEvent), MAX_EVENTS)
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
    const trimmed = trimSessionEventsToLimit(events, MAX_EVENTS)
    storage.setItem(agentSessionStorageKey(canvasId), JSON.stringify(trimmed))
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
