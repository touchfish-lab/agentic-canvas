/** AgentHarness:独立于 React 的 turn/工具循环。 */

import type { AgentHistoryMessage, AgentImage, AgentRuntime } from '../../shared/agent-runtime'
import type { ContextSnapshot } from '../context/types'
import type { StepPlanner } from '../runtime/step-planner'
import type { AgentError } from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { ToolGuardResult } from '../quality/scene-routing'

/** UI 消费的 harness 事件。 */
export type HarnessEvent =
  | {
      readonly kind: 'turn-started'
      readonly turnId: string
      readonly input: string
      /** 重试发起的轮次:输入与上一轮相同,消费方不应再记一条「用户消息」 */
      readonly retry?: boolean
      readonly images?: readonly AgentImage[]
    }
  | { readonly kind: 'episode-started'; readonly turnId: string; readonly episode: string }
  | { readonly kind: 'thinking-delta'; readonly turnId: string; readonly text: string }
  | { readonly kind: 'thinking-done'; readonly turnId: string }
  | { readonly kind: 'text-delta'; readonly turnId: string; readonly text: string }
  | { readonly kind: 'text-done'; readonly turnId: string }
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
  | { readonly kind: 'error'; readonly turnId: string; readonly error: AgentError }
  | { readonly kind: 'turn-finished'; readonly turnId: string }
  | { readonly kind: 'turn-failed'; readonly turnId: string; readonly message: string }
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
    }

export interface HarnessPlugin {
  readonly name: string
  /** 只观察 harness 事件;不得改变事件顺序或吞掉异常。 */
  onEvent?(event: HarnessEvent): void
}

export interface AgentHarnessDeps {
  readonly runtime: AgentRuntime
  /** 工具执行桥接:与现有 AgentPanelDeps 同形,由组装层注入。 */
  readonly executeTool: (call: ToolCall, episode: string) => Promise<ToolExecutionResult>
  /** 刷新/重挂载后恢复上一轮输入,让错误气泡的重试仍然可用。 */
  readonly initialLastInput?: {
    readonly text: string
    readonly images?: readonly AgentImage[]
  }
  /** 本轮开始前的 session 历史;真实 provider 用于多轮上下文。 */
  readonly history?: () => readonly AgentHistoryMessage[]
  /** 本轮画布上下文;真实 provider 作为 system 注入。 */
  readonly context?: () => ContextSnapshot | undefined
  /** 工具执行前的策略门禁;返回拒绝时不会调用 executeTool,模型会看到可重试错误。 */
  readonly guardToolCall?: (
    call: ToolCall,
    input: string,
    createdElementsBefore: number,
  ) => ToolGuardResult
  /** 可替换的 step planner;默认使用内置 planStep。 */
  readonly stepPlanner?: StepPlanner
  /** M2 扩展点:telemetry、context、memory recorder 等以插件观察事件。 */
  readonly plugins?: readonly HarnessPlugin[]
}

export interface HarnessState {
  readonly turnId: string | null
  readonly busy: boolean
}
