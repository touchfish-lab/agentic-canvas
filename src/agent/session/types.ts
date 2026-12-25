/** per-canvas agent session: append-only typed event log。 */

import type { HarnessStopReason } from '../harness/types'
import type { CanvasWriteMode } from '../runtime/providers/types'
import type { AgentHistoryThinkingBlock, AgentImage } from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'

interface BaseEvent {
  readonly id: string
  readonly turnId: string
  readonly at: number
}

export type AgentSessionEvent =
  | (BaseEvent & {
      readonly kind: 'user'
      readonly text: string
      readonly mentionedIds?: readonly string[]
      readonly images?: readonly AgentImage[]
      /** 本轮指令发起时的画布写入权限模式，供刷新与重试恢复 */
      readonly writeMode?: CanvasWriteMode
      /** 标记为运行中实时 Steering 纠偏消息，避免被当作整轮重试的原始输入 */
      readonly isSteer?: true
    })
  | (BaseEvent & {
      readonly kind: 'thinking'
      readonly text: string
      readonly durationMs?: number
      /** 关联的工具调用 ID，用于跨会话恢复推理上下文 */
      readonly toolCallIds?: readonly string[]
      /** Anthropic extended thinking 签名 */
      readonly signature?: string
      /** Anthropic extended thinking 完整思考块（含 redacted_thinking） */
      readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
    })
  | (BaseEvent & { readonly kind: 'assistant'; readonly text: string })
  | (BaseEvent & {
      readonly kind: 'tool-call'
      readonly call: ToolCall
      readonly episode: string
      readonly step?: number
    })
  | (BaseEvent & {
      readonly kind: 'tool-result'
      readonly call: ToolCall
      readonly result: ToolExecutionResult
      readonly step?: number
      readonly durationMs?: number
    })
  | (BaseEvent & {
      readonly kind: 'error'
      readonly message: string
      readonly retryable: boolean
      readonly appliedTransactions?: number
    })
  | (BaseEvent & { readonly kind: 'episode'; readonly episode: string })
  /** 每次尝试开始时的受保护选区。空数组表示确认没有选区，旧会话可能没有记录。 */
  | (BaseEvent & { readonly kind: 'selection'; readonly selectedIds: readonly string[] })
  | (BaseEvent & {
      readonly kind: 'canvas'
      readonly action: 'undo' | 'redo'
      readonly text: string
    })
  | (BaseEvent & {
      readonly kind: 'context'
      readonly text: string
      readonly hash: string
      readonly selectedIds: readonly string[]
      readonly elementCount: number
      readonly estimatedChars: number
      readonly estimatedTokens: number
    })
  | (BaseEvent & {
      readonly kind: 'request'
      readonly repair?: string
      readonly provider: string
      readonly model: string
      readonly toolNames: readonly string[]
      readonly contextHash?: string
      readonly estimatedTokens: number
      readonly contextWindow: number
      readonly outputTokens: number
      readonly step?: number
    })
  | (BaseEvent & {
      readonly kind: 'compaction-start'
      readonly compactionId: string
    })
  | (BaseEvent & {
      readonly kind: 'compaction-end'
      readonly compactionId: string
    })
  | (BaseEvent & {
      readonly kind: 'compaction'
      readonly summary: string
      readonly compactedMessages: number
      readonly tokensBefore: number
      readonly tokensAfter: number
      readonly shadowedEventIds: readonly string[]
    })
  | (BaseEvent & {
      readonly kind: 'turn'
      readonly stopReason?: HarnessStopReason
      readonly status: 'finished' | 'failed' | 'aborted' | 'interrupted'
    })

/** append 时由 session 生成 id/at。 */
export type AgentSessionEventInput =
  | {
      readonly kind: 'user'
      readonly turnId: string
      readonly text: string
      readonly mentionedIds?: readonly string[]
      readonly images?: readonly AgentImage[]
      readonly writeMode?: CanvasWriteMode
      readonly isSteer?: true
    }
  | {
      readonly kind: 'thinking'
      readonly turnId: string
      readonly text: string
      readonly durationMs?: number
      readonly toolCallIds?: readonly string[]
      readonly signature?: string
      readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
    }
  | { readonly kind: 'assistant'; readonly turnId: string; readonly text: string }
  | {
      readonly kind: 'tool-call'
      readonly turnId: string
      readonly call: ToolCall
      readonly episode: string
      readonly step?: number
    }
  | {
      readonly kind: 'tool-result'
      readonly turnId: string
      readonly call: ToolCall
      readonly result: ToolExecutionResult
      readonly step?: number
      readonly durationMs?: number
    }
  | {
      readonly kind: 'error'
      readonly turnId: string
      readonly message: string
      readonly retryable: boolean
      readonly appliedTransactions?: number
    }
  | { readonly kind: 'episode'; readonly turnId: string; readonly episode: string }
  | { readonly kind: 'selection'; readonly turnId: string; readonly selectedIds: readonly string[] }
  | {
      readonly kind: 'canvas'
      readonly turnId: string
      readonly action: 'undo' | 'redo'
      readonly text: string
    }
  | {
      readonly kind: 'context'
      readonly turnId: string
      readonly text: string
      readonly hash: string
      readonly selectedIds: readonly string[]
      readonly elementCount: number
      readonly estimatedChars: number
      readonly estimatedTokens: number
    }
  | {
      readonly kind: 'request'
      readonly repair?: string
      readonly turnId: string
      readonly provider: string
      readonly model: string
      readonly toolNames: readonly string[]
      readonly contextHash?: string
      readonly estimatedTokens: number
      readonly contextWindow: number
      readonly outputTokens: number
      readonly step?: number
    }
  | {
      readonly kind: 'compaction-start'
      readonly turnId: string
      readonly compactionId: string
    }
  | {
      readonly kind: 'compaction-end'
      readonly turnId: string
      readonly compactionId: string
    }
  | {
      readonly kind: 'compaction'
      readonly turnId: string
      readonly summary: string
      readonly compactedMessages: number
      readonly tokensBefore: number
      readonly tokensAfter: number
      readonly shadowedEventIds: readonly string[]
    }
  | {
      readonly kind: 'turn'
      readonly stopReason?: HarnessStopReason
      readonly turnId: string
      readonly status: 'finished' | 'failed' | 'aborted' | 'interrupted'
    }
