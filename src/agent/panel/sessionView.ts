/** 从 AgentSession event log 派生 AgentPanel 视图;UI 不再持有第二份快照。 */

import type { ToolExecutionResult } from '../../shared/tool-protocol'
import type { AgentSessionEvent } from '../session/types'
import type { ChatEntry, ExecutionRecordEntry } from './types'

export interface AgentSessionView {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
  readonly episodePrompts: Readonly<Record<string, string>>
  readonly episodeModels: Readonly<Record<string, string>>
}

/** 把仍是 running 的记录收尾:刷新后 sessionView 与实时流共用同一收尾语义。 */
export function closeRunningRecords(
  records: readonly ExecutionRecordEntry[],
  message: string,
): ExecutionRecordEntry[] {
  return records.map((record) => {
    if (record.status !== 'running') return record
    const result: ToolExecutionResult = {
      ok: false,
      toolName: record.toolName,
      callId: record.callId,
      code: 'execution_failed',
      message,
    }
    return { ...record, status: 'failure' as const, result }
  })
}

export function deriveSessionView(events: readonly AgentSessionEvent[]): AgentSessionView {
  const entries: ChatEntry[] = []
  const records: ExecutionRecordEntry[] = []
  const episodes: string[] = []
  const episodePrompts: Record<string, string> = {}
  const episodeModels: Record<string, string> = {}
  const promptByTurn = new Map<string, string>()
  const modelByTurn = new Map<string, string>()
  const episodeByTurn = new Map<string, string>()
  // tool-call 本身不记 turnId 之外的信息,turn 事件收尾时需要靠它反查
  const turnOfCall = new Map<string, string>()

  for (const event of events) {
    switch (event.kind) {
      case 'user':
        promptByTurn.set(event.turnId, event.text)
        entries.push({
          kind: 'user',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          ...(event.images === undefined ? {} : { images: event.images }),
        })
        break
      case 'thinking':
        entries.push({
          kind: 'agent-thinking',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          done: true,
        })
        break
      case 'assistant':
        entries.push({
          kind: 'agent-text',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          done: true,
        })
        break
      case 'error':
        entries.push({
          kind: 'error',
          id: event.id,
          turnId: event.turnId,
          message: event.message,
          retryable: event.retryable,
        })
        break
      case 'episode': {
        if (!episodes.includes(event.episode)) episodes.push(event.episode)
        episodeByTurn.set(event.turnId, event.episode)
        const prompt = promptByTurn.get(event.turnId)
        if (prompt !== undefined && prompt !== '') {
          episodePrompts[event.episode] = prompt
        }
        const model = modelByTurn.get(event.turnId)
        if (model !== undefined) {
          episodeModels[event.episode] = model
        }
        break
      }
      case 'tool-call':
        turnOfCall.set(event.call.callId, event.turnId)
        records.push({
          callId: event.call.callId,
          toolName: event.call.toolName,
          episode: event.episode,
          turnId: event.turnId,
          inputSummary: JSON.stringify(event.call.input).slice(0, 120),
          status: 'running',
          ...(event.step === undefined ? {} : { step: event.step }),
        })
        break
      case 'tool-result': {
        const index = records.findIndex((record) => record.callId === event.call.callId)
        if (index >= 0) {
          records[index] = {
            ...records[index]!,
            toolName: event.call.toolName,
            inputSummary: JSON.stringify(event.call.input).slice(0, 120),
            status: event.result.ok ? 'success' : 'failure',
            result: event.result,
            ...(event.step === undefined ? {} : { step: event.step }),
            ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
          }
        }
        break
      }
      case 'request': {
        modelByTurn.set(event.turnId, event.model)
        const ep = episodeByTurn.get(event.turnId)
        if (ep !== undefined) {
          episodeModels[ep] = event.model
        }
        break
      }
      case 'canvas':
      case 'compaction':
      case 'compaction-start':
      case 'compaction-end':
      case 'context':
        // context/compaction 不直接生成 UI 条目;保留用于 replay/compaction
        break
      case 'turn': {
        // 没有 tool-result 的调用必须在这里收尾,否则刷新后永远显示「运行中」
        const message =
          event.status === 'aborted'
            ? '本轮已取消,该工具调用没有产生结果'
            : event.status === 'interrupted'
              ? '上次会话在工具返回结果前中断,未产生结果'
              : '本轮在工具返回结果前结束'
        for (let index = 0; index < records.length; index += 1) {
          const record = records[index]!
          if (record.status !== 'running') continue
          if (turnOfCall.get(record.callId) !== event.turnId) continue
          records[index] = closeRunningRecords([record], message)[0]!
        }
        break
      }
    }
  }

  // 刷新/崩溃可能留下没有 turn 收尾的 tool-call;恢复时统一标成中断,
  // 否则 UI 会永远显示「执行中」,下一轮用户也无法判断状态。
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!
    if (record.status !== 'running') continue
    records[index] = closeRunningRecords([record], '上次会话在工具返回结果前中断,未产生结果')[0]!
  }

  return { entries, records, episodes, episodePrompts, episodeModels }
}
