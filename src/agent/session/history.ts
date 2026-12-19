/** AgentSession events → provider-neutral history;真实模型多轮恢复的桥。 */

import type { AgentHistoryMessage, AgentHistoryToolCall } from '../../shared/agent-runtime'
import type { ToolExecutionResult } from '../../shared/tool-protocol'
import type { AgentSessionEvent } from './types'

const CHECKPOINT_PREAMBLE =
  'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.'

function toolResultContent(result: ToolExecutionResult): string {
  const base = result.ok ? (result.summary ?? '已完成') : `${result.code}: ${result.message}`
  if (!result.ok || result.output === undefined) return base
  try {
    const serialized = JSON.stringify(result.output)
    if (serialized === undefined) return base
    return `${base}\noutput: ${serialized.length > 4000 ? `${serialized.slice(0, 4000)}…` : serialized}`
  } catch {
    return base
  }
}

export function buildSessionHistory(
  events: readonly AgentSessionEvent[],
): readonly AgentHistoryMessage[] {
  const latestCompaction = [...events].reverse().find((event) => event.kind === 'compaction')
  const shadowed = new Set(
    latestCompaction?.kind === 'compaction' ? latestCompaction.shadowedEventIds : [],
  )
  const messages: AgentHistoryMessage[] = []
  if (latestCompaction?.kind === 'compaction' && latestCompaction.summary !== '') {
    messages.push({
      role: 'user',
      content: `${CHECKPOINT_PREAMBLE}\n\n<compacted-summary>\n${latestCompaction.summary}\n</compacted-summary>`,
    })
  }
  let assistantText = ''
  let toolCalls: AgentHistoryToolCall[] = []

  const flushAssistant = (): void => {
    if (assistantText === '' && toolCalls.length === 0) return
    messages.push({
      role: 'assistant',
      content: assistantText,
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
    })
    assistantText = ''
    toolCalls = []
  }

  for (const event of events) {
    if (shadowed.has(event.id)) continue
    switch (event.kind) {
      case 'user':
        flushAssistant()
        messages.push({
          role: 'user',
          content: event.text,
          ...(event.images === undefined ? {} : { images: event.images }),
        })
        break
      case 'assistant':
        assistantText += event.text
        break
      case 'tool-call':
        toolCalls.push({
          callId: event.call.callId,
          toolName: event.call.toolName,
          input: event.call.input,
        })
        break
      case 'canvas':
        flushAssistant()
        messages.push({ role: 'user', content: `[画布操作] ${event.text}` })
        break
      case 'tool-result':
        flushAssistant()
        messages.push({
          role: 'tool',
          toolCallId: event.call.callId,
          content: toolResultContent(event.result),
          ...(event.result.ok ? {} : { isError: true }),
        })
        break
      case 'thinking':
      case 'compaction':
      case 'compaction-start':
      case 'compaction-end':
      case 'request':
      case 'selection':
      case 'context':
      case 'error':
      case 'episode':
      case 'turn':
        break
    }
  }
  flushAssistant()
  return pairToolResults(messages)
}

/**
 * 补齐缺失的 tool 结果。
 *
 * 工具执行中卸载/刷新会留下「有 tool-call 无 tool-result」的历史,真实 provider 会以
 * 400 invalid tool pairing 拒绝,之后每一轮都失败;这里按 callId 补一条失败结果兜底。
 */
function pairToolResults(messages: readonly AgentHistoryMessage[]): readonly AgentHistoryMessage[] {
  const paired: AgentHistoryMessage[] = []
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined) continue
    paired.push(message)
    if (message.role !== 'assistant' || message.toolCalls === undefined) continue

    const results = new Map<string, AgentHistoryMessage>()
    let cursor = index + 1
    while (cursor < messages.length && messages[cursor]?.role === 'tool') {
      const result = messages[cursor] as AgentHistoryMessage & { toolCallId: string }
      results.set(result.toolCallId, result)
      cursor += 1
    }
    // tool 消息必须紧跟 assistant,且顺序与 toolCalls 一致
    for (const call of message.toolCalls) {
      paired.push(
        results.get(call.callId) ?? {
          role: 'tool',
          toolCallId: call.callId,
          content: 'aborted: 本轮在工具返回结果前中断,未产生结果',
          isError: true,
        },
      )
    }
    index = cursor - 1
  }
  return paired
}
