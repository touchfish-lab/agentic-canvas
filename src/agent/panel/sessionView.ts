/** 从 AgentSession event log 派生 AgentPanel 视图;UI 不再持有第二份快照。 */

import type { AgentSessionEvent } from '../session/types'
import type { ChatEntry, ExecutionRecordEntry } from './types'

export interface AgentSessionView {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
}

export function deriveSessionView(events: readonly AgentSessionEvent[]): AgentSessionView {
  const entries: ChatEntry[] = []
  const records: ExecutionRecordEntry[] = []
  const episodes: string[] = []

  for (const event of events) {
    switch (event.kind) {
      case 'user':
        entries.push({ kind: 'user', id: event.id, text: event.text })
        break
      case 'assistant':
        entries.push({ kind: 'agent-text', id: event.id, text: event.text, done: true })
        break
      case 'error':
        entries.push({
          kind: 'error',
          id: event.id,
          message: event.message,
          retryable: event.retryable,
        })
        break
      case 'episode':
        if (!episodes.includes(event.episode)) episodes.push(event.episode)
        break
      case 'tool-call':
        records.push({
          callId: event.call.callId,
          toolName: event.call.toolName,
          episode: event.episode,
          inputSummary: JSON.stringify(event.call.input).slice(0, 120),
          status: 'running',
        })
        break
      case 'tool-result': {
        const index = records.findIndex((record) => record.callId === event.call.callId)
        if (index >= 0) {
          records[index] = {
            ...records[index]!,
            status: event.result.ok ? 'success' : 'failure',
            result: event.result,
          }
        }
        break
      }
      case 'compaction':
      case 'compaction-start':
      case 'compaction-end':
      case 'request':
      case 'context':
      case 'turn':
        // context/turn 生命周期不直接生成 UI 条目;保留用于 replay/compaction
        break
    }
  }

  return { entries, records, episodes }
}
