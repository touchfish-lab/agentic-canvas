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

/** M1 只有 default 一个 thread,其它 id 的画布也应尝试读取它,否则老对话永远不会被迁移。 */
function readLegacyRaw(canvasId: string, storage: Storage): string | null {
  return (
    storage.getItem(legacyKey(canvasId)) ??
    (canvasId === 'default' ? null : storage.getItem(LEGACY_DEFAULT_KEY))
  )
}

export function clearLegacyThread(canvasId: string, storage: Storage): void {
  try {
    storage.removeItem(legacyKey(canvasId))
    if (canvasId !== 'default') storage.removeItem(LEGACY_DEFAULT_KEY)
  } catch {
    // 忽略
  }
}

export function migrateLegacyThread(canvasId: string, storage: Storage): AgentSessionEventInput[] {
  try {
    const raw = readLegacyRaw(canvasId, storage)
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
      // 只有带真实结果的调用才能成对迁移:running/failed 的记录迁移过来会变成
      // 「有 tool-call 无 tool-result」,真实 provider 会直接 400 拒绝整段历史
      if (record.result === null || typeof record.result !== 'object') continue
      const episode = typeof record.episode === 'string' ? record.episode : turnId
      const call = { callId: record.callId, toolName: record.toolName, input: {} }
      inputs.push({ kind: 'tool-call', turnId, call, episode })
      inputs.push({
        kind: 'tool-result',
        turnId,
        call,
        result: record.result as never,
      })
    }

    for (const episode of parsed.episodes ?? []) {
      if (typeof episode === 'string') inputs.push({ kind: 'episode', turnId, episode })
    }

    // 旧键由调用方在 session 真正落盘后清理(clearLegacyThread),避免写失败后数据已删
    return inputs
  } catch {
    return []
  }
}
