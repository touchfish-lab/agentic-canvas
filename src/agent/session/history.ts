/** AgentSession events → provider-neutral history;真实模型多轮恢复的桥。 */

import type {
  AgentHistoryMessage,
  AgentHistoryThinkingBlock,
  AgentHistoryToolCall,
} from '../../shared/agent-runtime'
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
  let seenCallIds = new Set<string>()
  let pendingReasoning = ''
  let pendingThinkingBlocks: AgentHistoryThinkingBlock[] = []
  let pendingToolCallIds = new Set<string>()
  const activeToolCallIds = new Set<string>()
  const deferredCanvasMessages: AgentHistoryMessage[] = []

  const resetPendingThinking = (): void => {
    pendingReasoning = ''
    pendingThinkingBlocks = []
    pendingToolCallIds = new Set<string>()
  }

  const flushDeferredCanvas = (): void => {
    if (deferredCanvasMessages.length === 0) return
    messages.push(...deferredCanvasMessages)
    deferredCanvasMessages.length = 0
  }

  const flushAssistant = (): void => {
    if (assistantText === '' && toolCalls.length === 0) {
      resetPendingThinking()
      return
    }
    const matchesPendingThinking =
      toolCalls.length > 0 &&
      (pendingToolCallIds.size === 0 ||
        toolCalls.some((call) => pendingToolCallIds.has(call.callId)))
    const reasoningContent =
      matchesPendingThinking && pendingReasoning !== '' ? pendingReasoning : undefined
    const thinkingBlocks =
      matchesPendingThinking && pendingThinkingBlocks.length > 0
        ? [...pendingThinkingBlocks]
        : undefined
    messages.push({
      role: 'assistant',
      content: assistantText,
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
      ...(reasoningContent === undefined ? {} : { reasoningContent }),
      ...(thinkingBlocks === undefined ? {} : { thinkingBlocks }),
    })
    for (const call of toolCalls) {
      activeToolCallIds.add(call.callId)
    }
    assistantText = ''
    toolCalls = []
    seenCallIds = new Set<string>()
    resetPendingThinking()
  }

  for (const event of events) {
    if (shadowed.has(event.id)) continue
    switch (event.kind) {
      case 'user':
        flushAssistant()
        activeToolCallIds.clear()
        flushDeferredCanvas()
        messages.push({
          role: 'user',
          content: event.text,
          ...(event.images === undefined ? {} : { images: event.images }),
        })
        break
      case 'thinking':
        if (event.text !== '') {
          pendingReasoning =
            pendingReasoning === '' ? event.text : `${pendingReasoning}\n${event.text}`
        }
        if (event.thinkingBlocks !== undefined && event.thinkingBlocks.length > 0) {
          pendingThinkingBlocks.push(...event.thinkingBlocks)
        } else if (event.signature !== undefined && event.signature !== '') {
          pendingThinkingBlocks.push({
            type: 'thinking',
            thinking: event.text,
            signature: event.signature,
          })
        }
        if (event.toolCallIds !== undefined) {
          for (const callId of event.toolCallIds) {
            pendingToolCallIds.add(callId)
          }
        }
        break
      case 'assistant':
        assistantText += event.text
        break
      case 'tool-call':
        if (seenCallIds.has(event.call.callId)) break
        seenCallIds.add(event.call.callId)
        toolCalls.push({
          callId: event.call.callId,
          toolName: event.call.toolName,
          input: event.call.input,
        })
        break
      case 'canvas': {
        const canvasMessage: AgentHistoryMessage = {
          role: 'user',
          content: `[画布操作] ${event.text}`,
        }
        // 避免在 tool-call 与其 tool-result 之间插入 user 消息破坏协议配对
        if (toolCalls.length > 0 || activeToolCallIds.size > 0) {
          deferredCanvasMessages.push(canvasMessage)
        } else {
          flushAssistant()
          messages.push(canvasMessage)
        }
        break
      }
      case 'tool-result':
        flushAssistant()
        messages.push({
          role: 'tool',
          toolCallId: event.call.callId,
          content: toolResultContent(event.result),
          ...(event.result.ok ? {} : { isError: true }),
        })
        activeToolCallIds.delete(event.call.callId)
        if (activeToolCallIds.size === 0) {
          flushDeferredCanvas()
        }
        break
      case 'error':
      case 'turn':
        flushAssistant()
        activeToolCallIds.clear()
        flushDeferredCanvas()
        break
      case 'compaction':
      case 'compaction-start':
      case 'compaction-end':
      case 'request':
      case 'selection':
      case 'context':
      case 'episode':
        break
    }
  }
  flushAssistant()
  activeToolCallIds.clear()
  flushDeferredCanvas()
  return pairToolResults(messages)
}

/**
 * 补齐缺失的 tool 结果并剥离无配对前置 assistant.toolCalls 的前导或孤立 tool 消息。
 *
 * 工具执行中卸载/刷新会留下「有 tool-call 无 tool-result」的历史,真实 provider 会以
 * 400 invalid tool pairing 拒绝,之后每一轮都失败;这里按 callId 补一条失败结果兜底。
 */
function pairToolResults(messages: readonly AgentHistoryMessage[]): readonly AgentHistoryMessage[] {
  const paired: AgentHistoryMessage[] = []
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined) continue
    // 跳过没有匹配前置 assistant.toolCalls 的前导或孤立 role:'tool' 消息
    if (message.role === 'tool') continue
    if (message.role !== 'assistant' || message.toolCalls === undefined) {
      paired.push(message)
      continue
    }

    const dedupedCalls: AgentHistoryToolCall[] = []
    const callIdSet = new Set<string>()
    for (const call of message.toolCalls) {
      if (callIdSet.has(call.callId)) continue
      callIdSet.add(call.callId)
      dedupedCalls.push(call)
    }
    paired.push(
      dedupedCalls.length === message.toolCalls.length
        ? message
        : { ...message, toolCalls: dedupedCalls },
    )

    const results = new Map<string, AgentHistoryMessage>()
    let cursor = index + 1
    while (cursor < messages.length && messages[cursor]?.role === 'tool') {
      const result = messages[cursor] as AgentHistoryMessage & { toolCallId: string }
      if (callIdSet.has(result.toolCallId)) {
        results.set(result.toolCallId, result)
      }
      cursor += 1
    }
    // tool 消息必须紧跟 assistant,且顺序与 toolCalls 一致
    for (const call of dedupedCalls) {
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
