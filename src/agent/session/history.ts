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
  interface StoredThinkingMeta {
    readonly reasoningContent?: string
    readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
  }
  const thinkingByCallId = new Map<string, StoredThinkingMeta>()
  const activeToolCallIds = new Set<string>()
  const deferredCanvasMessages: AgentHistoryMessage[] = []

  const resetPendingThinking = (): void => {
    pendingReasoning = ''
    pendingThinkingBlocks = []
  }

  const flushDeferredCanvas = (): void => {
    if (deferredCanvasMessages.length === 0) return
    messages.push(...deferredCanvasMessages)
    deferredCanvasMessages.length = 0
  }

  const resolveThinkingForToolCalls = (
    calls: readonly AgentHistoryToolCall[],
  ): StoredThinkingMeta | undefined => {
    if (calls.length === 0) return undefined
    const matchedEntries: StoredThinkingMeta[] = []
    const seenEntries = new Set<StoredThinkingMeta>()
    for (const call of calls) {
      const entry = thinkingByCallId.get(call.callId)
      if (entry !== undefined && !seenEntries.has(entry)) {
        seenEntries.add(entry)
        matchedEntries.push(entry)
      }
    }
    if (matchedEntries.length > 0) {
      const reasoningParts = matchedEntries
        .map((entry) => entry.reasoningContent)
        .filter((part): part is string => part !== undefined && part !== '')
      const blocks = matchedEntries.flatMap((entry) => entry.thinkingBlocks ?? [])
      return {
        ...(reasoningParts.length === 0 ? {} : { reasoningContent: reasoningParts.join('\n') }),
        ...(blocks.length === 0 ? {} : { thinkingBlocks: blocks }),
      }
    }
    if (pendingReasoning === '' && pendingThinkingBlocks.length === 0) return undefined
    return {
      ...(pendingReasoning === '' ? {} : { reasoningContent: pendingReasoning }),
      ...(pendingThinkingBlocks.length === 0 ? {} : { thinkingBlocks: [...pendingThinkingBlocks] }),
    }
  }

  const flushAssistant = (): void => {
    if (assistantText === '' && toolCalls.length === 0) {
      resetPendingThinking()
      return
    }
    const thinkingMeta = resolveThinkingForToolCalls(toolCalls)
    messages.push({
      role: 'assistant',
      content: assistantText,
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
      ...(thinkingMeta?.reasoningContent === undefined
        ? {}
        : { reasoningContent: thinkingMeta.reasoningContent }),
      ...(thinkingMeta?.thinkingBlocks === undefined
        ? {}
        : { thinkingBlocks: thinkingMeta.thinkingBlocks }),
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
      case 'thinking': {
        const blocks: AgentHistoryThinkingBlock[] =
          event.thinkingBlocks !== undefined && event.thinkingBlocks.length > 0
            ? [...event.thinkingBlocks]
            : event.signature !== undefined && event.signature !== ''
              ? [{ type: 'thinking', thinking: event.text, signature: event.signature }]
              : []
        if (event.toolCallIds !== undefined && event.toolCallIds.length > 0) {
          const entry: StoredThinkingMeta = {
            ...(event.text === '' ? {} : { reasoningContent: event.text }),
            ...(blocks.length === 0 ? {} : { thinkingBlocks: blocks }),
          }
          for (const callId of event.toolCallIds) {
            const existing = thinkingByCallId.get(callId)
            if (existing === undefined) {
              thinkingByCallId.set(callId, entry)
            } else {
              const mergedReasoning =
                existing.reasoningContent && entry.reasoningContent
                  ? `${existing.reasoningContent}\n${entry.reasoningContent}`
                  : (existing.reasoningContent ?? entry.reasoningContent)
              const mergedBlocks = [
                ...(existing.thinkingBlocks ?? []),
                ...(entry.thinkingBlocks ?? []),
              ]
              thinkingByCallId.set(callId, {
                ...(mergedReasoning === undefined ? {} : { reasoningContent: mergedReasoning }),
                ...(mergedBlocks.length === 0 ? {} : { thinkingBlocks: mergedBlocks }),
              })
            }
          }
        } else {
          if (event.text !== '') {
            pendingReasoning =
              pendingReasoning === '' ? event.text : `${pendingReasoning}\n${event.text}`
          }
          if (blocks.length > 0) {
            pendingThinkingBlocks.push(...blocks)
          }
        }
        break
      }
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
