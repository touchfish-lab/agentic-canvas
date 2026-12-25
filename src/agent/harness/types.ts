/** AgentHarness:独立于 React 的 turn/工具循环、DSH 中间件、步数与熔断护栏及实时 Steering。 */

import type {
  AgentError,
  AgentHistoryMessage,
  AgentHistoryThinkingBlock,
  AgentImage,
  AgentRuntime,
} from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { ContextSnapshot } from '../context/types'
import type { EditReceipt } from '../quality/edit-receipt'
import type { ToolGuardResult } from '../quality/scene-routing'
import type { CanvasWriteMode } from '../runtime/providers/types'
import type { StepPlanner } from '../runtime/step-planner'

/** Turn 结束原因（参考 DeepSeek Harness 明确区分正常结束、时长/步数上限停止与死循环熔断）。 */
export const HARNESS_STOP_REASONS = [
  'completed',
  'aborted',
  'max_steps',
  'max_duration',
  'loop_detected',
  'error',
] as const
export type HarnessStopReason = (typeof HARNESS_STOP_REASONS)[number]

/** beforeToolCall 中间件入参。 */
export interface BeforeToolCallContext {
  readonly turnId: string
  readonly episode: string
  readonly step: number
  readonly input: string
  readonly call: ToolCall
}

/** beforeToolCall 中间件决策：继续（可改写 call）或拦截短路并回传结构化错误结果。 */
export type BeforeToolCallDecision =
  | { readonly kind: 'continue'; readonly call?: ToolCall }
  | { readonly kind: 'block'; readonly result: ToolExecutionResult }

/** afterToolCall 中间件入参。 */
export interface AfterToolCallContext {
  readonly turnId: string
  readonly episode: string
  readonly step: number
  readonly input: string
  readonly call: ToolCall
  readonly result: ToolExecutionResult
  readonly durationMs: number
}

/** UI 消费的 harness 事件。 */
export type HarnessEvent =
  | {
      readonly kind: 'turn-started'
      readonly turnId: string
      readonly input: string
      /** 重试发起的轮次:输入与上一轮相同,消费方不应再记一条「用户消息」 */
      readonly retry?: boolean
      readonly mentionedIds?: readonly string[]
      readonly images?: readonly AgentImage[]
      readonly writeMode?: CanvasWriteMode
    }
  | { readonly kind: 'episode-started'; readonly turnId: string; readonly episode: string }
  | { readonly kind: 'thinking-delta'; readonly text: string; readonly turnId: string }
  | { readonly kind: 'thinking-done'; readonly turnId: string }
  | {
      readonly kind: 'thinking-meta'
      readonly turnId: string
      readonly toolCallIds: readonly string[]
      readonly reasoningContent?: string
      readonly signature?: string
      readonly thinkingBlocks?: readonly AgentHistoryThinkingBlock[]
    }
  | { readonly kind: 'text-delta'; readonly turnId: string; readonly text: string }
  | { readonly kind: 'text-done'; readonly turnId: string }
  | {
      readonly kind: 'tool-call-args-delta'
      readonly turnId: string
      readonly callId: string
      readonly toolName: string
      readonly delta: string
      readonly partialJson: string
      readonly episode: string
    }
  | {
      readonly kind: 'tool-started'
      readonly turnId: string
      readonly call: ToolCall
      readonly episode: string
      readonly step?: number
    }
  | {
      readonly kind: 'tool-finished'
      readonly turnId: string
      readonly call: ToolCall
      readonly result: ToolExecutionResult
      readonly step?: number
      readonly durationMs?: number
    }
  | {
      readonly kind: 'guard-triggered'
      readonly turnId: string
      readonly reason: 'max_steps' | 'max_duration' | 'loop_detected'
      readonly message: string
      readonly step: number
    }
  | {
      readonly kind: 'steer-queued'
      readonly turnId: string
      readonly text: string
    }
  | {
      readonly kind: 'steer-applied'
      readonly turnId: string
      readonly text: string
      readonly step: number
    }
  | {
      readonly kind: 'steer-dropped'
      readonly turnId: string
      readonly texts: readonly string[]
      readonly reason:
        'max_steps' | 'max_duration' | 'loop_detected' | 'error' | 'aborted' | 'turn_ended'
    }
  | { readonly kind: 'error'; readonly turnId: string; readonly error: AgentError }
  | {
      readonly kind: 'turn-finished'
      readonly turnId: string
      readonly stopReason?: HarnessStopReason
    }
  | {
      readonly kind: 'turn-failed'
      readonly turnId: string
      readonly message: string
      readonly retryable?: boolean
    }
  | { readonly kind: 'turn-aborted'; readonly turnId: string }
  | {
      readonly kind: 'context-snapshot'
      readonly turnId: string
      readonly context: ContextSnapshot
    }
  | {
      readonly kind: 'request'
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
      readonly kind: 'compaction'
      readonly turnId: string
      readonly summary: string
      readonly compactedMessages: number
      readonly tokensBefore: number
      readonly tokensAfter: number
      /** false 表示仅本次请求临时溢出降级，不持久遮蔽会话历史 */
      readonly durable?: boolean
    }

export type HarnessTurnEndReason = 'completed' | 'aborted' | 'failed'

export interface HarnessPlugin {
  readonly name: string
  /** 只观察 harness 事件;不得改变事件顺序或吞掉异常。 */
  onEvent?(event: HarnessEvent): void
  /** 轮次结束清理钩子：即使消费端提前 break 也会在 finally 中保证调用一次。 */
  onTurnEnd?(turnId: string, reason: HarnessTurnEndReason): void
  /** 工具执行前拦截钩子：可改写 call 或返回 block 短路执行。 */
  beforeToolCall?(
    ctx: BeforeToolCallContext,
  ): Promise<BeforeToolCallDecision | void> | BeforeToolCallDecision | void
  /** 工具执行后拦截钩子：可观测、脱敏或补充工具执行结果。 */
  afterToolCall?(
    ctx: AfterToolCallContext,
  ): Promise<ToolExecutionResult | void> | ToolExecutionResult | void
}

export type AgentHarnessPlugin = HarnessPlugin

export interface AgentHarnessDeps {
  readonly runtime: AgentRuntime
  readonly approvalResolved?: (callId: string) => boolean
  readonly flowReceipt?: (episode: string) => string | undefined
  /** 两个入口共用的真实提交凭据，分步入口仍由 Runtime 结算。 */
  readonly editReceipt?: (
    turnId: string,
  ) =>
    | Pick<EditReceipt, 'settle' | 'hasNewConnector' | 'deletedIds' | 'hasRejectedMindmap'>
    | undefined
  readonly localPlan?: (input: string, retryIds?: readonly string[]) => AgentRuntime | undefined
  /** 工具执行桥接:与现有 AgentPanelDeps 同形,由组装层注入。 */
  readonly executeTool: (
    call: ToolCall,
    episode: string,
    signal?: AbortSignal,
  ) => Promise<ToolExecutionResult>
  /** 刷新/重挂载后恢复上一轮输入,让错误气泡的重试仍然可用。 */
  readonly initialLastInput?: {
    readonly text: string
    readonly images?: readonly AgentImage[]
    readonly mentionedIds?: readonly string[]
    readonly writeMode?: CanvasWriteMode
  }
  /** 当前画布写入权限模式，随 turn-started 透传供会话持久化。 */
  readonly writeMode?: CanvasWriteMode
  /** 本轮开始前的 session 历史;真实 provider 用于多轮上下文。 */
  readonly history?: () => readonly AgentHistoryMessage[]
  /** 本轮画布上下文;真实 provider 作为 system 注入。 */
  readonly context?: (mentionedIds?: readonly string[]) => ContextSnapshot | undefined
  /** 工具执行前的策略门禁;返回拒绝时不会调用 executeTool,模型会看到可重试错误。 */
  readonly guardToolCall?: (
    call: ToolCall,
    input: string,
    createdElementsBefore: number,
  ) => ToolGuardResult
  /** 可替换的 step planner;默认使用内置 planStep。 */
  readonly stepPlanner?: StepPlanner
  /** M2/PR-C 扩展点:telemetry、memory recorder、工具前后中间件。 */
  readonly plugins?: readonly HarnessPlugin[]
  /** 可选单轮最大模型推理/工具步数上限；默认不限制，仅在显式传入有限正整数时生效。 */
  readonly maxSteps?: number
  /** 单轮最大运行时长上限（毫秒），默认 10 分钟（600000ms）；传入 Infinity 可关闭。 */
  readonly maxTurnDurationMs?: number
  /** 同一工具连续返回相同错误时的熔断阈值，默认 3。 */
  readonly maxConsecutiveToolErrors?: number
  /** 两次成功写入之间允许的参数错误次数，默认 8。 */
  readonly maxInvalidParameterErrors?: number
}

export interface HarnessState {
  readonly turnId: string | null
  readonly busy: boolean
}
