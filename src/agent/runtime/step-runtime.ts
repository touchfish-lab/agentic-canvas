/** Harness 驱动的单步 Runtime 协议:planner/压缩在 Harness step,Provider 只负责一次模型请求。 */

import type {
  AgentError,
  AgentHistoryThinkingBlock,
  ConversationInput,
} from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { CompactionPlan } from '../context/compaction'
import type { RequestAssembly } from './request-assembly'
import type { StepPlanner } from './step-planner'

export interface StepPreparation {
  readonly request: RequestAssembly
  readonly compaction: CompactionPlan
}

export type StepStreamEvent =
  | { readonly kind: 'thinking-delta'; readonly text: string }
  | { readonly kind: 'thinking-done' }
  | {
      readonly kind: 'thinking-meta'
      readonly toolCallIds: readonly string[]
      readonly reasoningContent?: string
      readonly signature?: string
      readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
    }
  | { readonly kind: 'text-delta'; readonly text: string }
  | { readonly kind: 'text-done' }
  | {
      readonly kind: 'tool-call-args-delta'
      readonly callId: string
      readonly toolName: string
      readonly delta: string
      readonly partialJson: string
      readonly episode: string
    }
  | { readonly kind: 'tool-call'; readonly call: ToolCall; readonly episode: string }
  | { readonly kind: 'error'; readonly error: AgentError }
  | {
      readonly kind: 'compaction'
      readonly summary: string
      readonly compactedMessages: number
      readonly tokensBefore: number
      readonly tokensAfter: number
      /** false 表示仅本次请求临时溢出降级，不持久遮蔽会话历史 */
      readonly durable?: boolean
    }
  | { readonly kind: 'request'; readonly request: RequestAssembly }
  | {
      readonly kind: 'step-done'
      readonly hasToolCalls: boolean
    }

export interface SteppableRuntime {
  beginTurn(input: ConversationInput): string
  prepareStep(planner: StepPlanner): Promise<StepPreparation>
  streamStep(): AsyncIterable<StepStreamEvent>
  resume(callId: string, result: ToolExecutionResult): void
  /** 可选实时纠偏注入：在下一步 prepareStep 前将用户中途补充说明追加到推理消息流。 */
  injectSteer?(text: string): void
  /** 终止时只消费尚未展示的回执，不调用模型。 */
  settleReceipt?(): string | undefined
  /** 按可选轮次标识结束本轮，避免已中止旧轮收尾覆盖新轮状态。 */
  endTurn(turnToken?: string): void
}
