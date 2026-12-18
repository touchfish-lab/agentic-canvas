/** Harness 驱动的单步 Runtime 协议:planner/压缩在 Harness step,Provider 只负责一次模型请求。 */

import type { AgentError, ConversationInput } from '../../shared/agent-runtime'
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
    }
  | { readonly kind: 'request'; readonly request: RequestAssembly }
  | {
      readonly kind: 'step-done'
      readonly hasToolCalls: boolean
      readonly repair?: string
    }

export interface SteppableRuntime {
  beginTurn(input: ConversationInput): string
  prepareStep(planner: StepPlanner): Promise<StepPreparation>
  streamStep(): AsyncIterable<StepStreamEvent>
  resume(callId: string, result: ToolExecutionResult): void
  /** 可选实时纠偏注入：在下一步 prepareStep 前将用户中途补充说明追加到推理消息流。 */
  injectSteer?(text: string): void
  /** 排队时立即让旧请求的写入约束生效，不必等下一次模型调用。 */
  onSteerQueued?(text: string): void
  /** 终止时只消费尚未展示的回执，不调用模型。 */
  settleReceipt?(): string | undefined
  endTurn(): void
}
