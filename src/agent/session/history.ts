/** AgentSession events → provider-neutral history;真实模型多轮恢复的桥。 */

import type { AgentHistoryMessage, AgentHistoryToolCall } from '../../shared/agent-runtime'
import type { AgentSessionEvent } from './types'

export function buildSessionHistory(
  events: readonly AgentSessionEvent[],
): readonly AgentHistoryMessage[] {
  const messages: AgentHistoryMessage[] = []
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
    switch (event.kind) {
      case 'user':
        flushAssistant()
        messages.push({ role: 'user', content: event.text })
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
      case 'tool-result':
        flushAssistant()
        messages.push({
          role: 'tool',
          toolCallId: event.call.callId,
          content: event.result.ok
            ? (event.result.summary ?? '已完成')
            : `${event.result.code}: ${event.result.message}`,
          ...(event.result.ok ? {} : { isError: true }),
        })
        break
      case 'compaction':
      case 'context':
      case 'error':
      case 'episode':
      case 'turn':
        break
    }
  }
  flushAssistant()
  return messages
}
