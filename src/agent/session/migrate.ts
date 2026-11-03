/** 把 M1 的 AgentPanel thread 快照迁移成 AgentSession 事件,避免升级后对话丢失。 */

import type { AgentSessionEventInput } from './types'

const LEGACY_DEFAULT_KEY = 'ac::agent::thread::v1'
const LEGACY_PREFIX = 'ac::agent::thread::v1::'

interface LegacyEntry {
  readonly kind?: string
  readonly text?: string
  readonly message?: string
  readonly retryable?: boolean
}

interface LegacyRecord {
  readonly callId?: string
  readonly toolName?: string
  readonly episode?: string
  readonly status?: string
  readonly result?: unknown
}

interface LegacyThread {
  readonly entries?: readonly LegacyEntry[]
  readonly records?: readonly LegacyRecord[]
  readonly episodes?: readonly string[]
}

function legacyKey(canvasId: string): string {
  return canvasId === 'default' ? LEGACY_DEFAULT_KEY : `${LEGACY_PREFIX}${canvasId}`
}

export function migrateLegacyThread(canvasId: string, storage: Storage): AgentSessionEventInput[] {
  try {
    const raw = storage.getItem(legacyKey(canvasId))
    if (!raw) return []
    const parsed = JSON.parse(raw) as LegacyThread
    const inputs: AgentSessionEventInput[] = []
    const turnId = 'legacy'

    for (const entry of parsed.entries ?? []) {
      if (entry.kind === 'user' && typeof entry.text === 'string') {
        inputs.push({ kind: 'user', turnId, text: entry.text })
      } else if (entry.kind === 'agent-text' && typeof entry.text === 'string') {
        inputs.push({ kind: 'assistant', turnId, text: entry.text })
      } else if (entry.kind === 'error' && typeof entry.message === 'string') {
        inputs.push({
          kind: 'error',
          turnId,
          message: entry.message,
          retryable: entry.retryable === true,
        })
      }
    }

    for (const record of parsed.records ?? []) {
      if (typeof record.callId !== 'string' || typeof record.toolName !== 'string') continue
      const episode = typeof record.episode === 'string' ? record.episode : turnId
      const call = { callId: record.callId, toolName: record.toolName, input: {} }
      inputs.push({ kind: 'tool-call', turnId, call, episode })
      if (record.result !== null && typeof record.result === 'object') {
        inputs.push({
          kind: 'tool-result',
          turnId,
          call,
          result: record.result as never,
        })
      }
    }

    for (const episode of parsed.episodes ?? []) {
      if (typeof episode === 'string') inputs.push({ kind: 'episode', turnId, episode })
    }

    if (inputs.length > 0) {
      storage.removeItem(legacyKey(canvasId))
    }
    return inputs
  } catch {
    return []
  }
}
