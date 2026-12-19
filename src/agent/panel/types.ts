/**
 * 对话面板装配依赖与视图类型(M1 任务 3.4、4.1~4.3)。
 *
 * 面板对 Runtime 实现与画布 store 均无感知(规格 agent-panel「Mock 模式装配」:
 * 组装层切换 Runtime 实现时面板代码零改动):
 * - runtime:只依赖 shared 的 AgentRuntime 接口;
 * - executeTool:工具执行桥接。面板收到 tool-call 事件后经它执行并拿到
 *   ToolExecutionResult,再经 runtime.resume 回传;组装层负责把
 *   createBuiltinToolRegistry 与画布 store 装配进去;
 * - onHighlight:引用定位回调。点击执行记录的 affectedIds chip 时触发,
 *   由组装层接 store 的 highlight/focus 瞬态(D13),面板不直接依赖 CanvasStore 类型。
 */

import type { AgentImage, AgentRuntime } from '../../shared/agent-runtime'
import type { ContextSnapshot } from '../context/types'
import type {
  DryRunResult,
  PlannedChanges,
  ToolCall,
  ToolExecutionResult,
} from '../../shared/tool-protocol'
import type { ToolGuardResult } from '../quality/scene-routing'
import type { AgentHarnessDeps, HarnessPlugin } from '../harness/types'

/** 对话面板的装配依赖(组装层注入,面板自身零实现知识)。 */
export interface AgentPanelDeps {
  readonly runtime: AgentRuntime
  readonly localPlan?: (input: string, retryIds?: readonly string[]) => AgentRuntime | undefined
  readonly deletionFingerprint?: (ids: readonly string[]) => string
  readonly selectionEdges?: (protectedIds?: readonly string[]) => ReadonlyMap<string, string>
  readonly flowReceipt?: (episode: string) => string | undefined
  readonly editReceipt?: AgentHarnessDeps['editReceipt']
  readonly selectionLabels?: (protectedIds?: readonly string[]) => ReadonlyMap<string, string>
  /**
   * 执行一次工具调用。episode 由面板从 tool-call 事件透传
   * (D14:episode 由 Runtime 生成,执行层只引用不生成)。
   */
  readonly executeTool: (
    call: ToolCall,
    episode: string,
    signal?: AbortSignal,
  ) => Promise<ToolExecutionResult>
  /** 可选 dry-run 试算回调:用于批量删除保护估算级联删除数量。 */
  readonly dryRunTool?: (call: ToolCall, episode: string) => Promise<DryRunResult>
  /** 工具执行前的策略门禁;只拒绝结构化请求回退成散元素,不改变普通工具语义。 */
  readonly guardToolCall?: (
    call: ToolCall,
    input: string,
    createdElementsBefore: number,
  ) => ToolGuardResult
  /** 元素引用定位:ids 为被点击引用指向的元素 ID。 */
  readonly onHighlight: (ids: readonly string[]) => void
  /** 当前画布上下文(每次 turn 取一次);找不到时返回 undefined。 */
  readonly context?: (mentionedIds?: readonly string[]) => ContextSnapshot | undefined
  /** 可选附加 Harness 插件（含 beforeToolCall / afterToolCall 中间件）。 */
  readonly plugins?: readonly HarnessPlugin[]
  /** 可选单轮最大步数上限覆盖（默认不限制）。 */
  readonly maxSteps?: number
  /** 可选单轮最大运行时长上限覆盖（毫秒，默认 10 分钟）。 */
  readonly maxTurnDurationMs?: number
  /** 可选连续相同工具报错熔断阈值覆盖。 */
  readonly maxConsecutiveToolErrors?: number
  /** 两次成功写入之间允许的参数错误次数，默认 8。 */
  readonly maxInvalidParameterErrors?: number
}

/** 待用户确认的批量删除保护状态 */
export interface PendingToolApproval {
  readonly call: ToolCall
  readonly episode: string
  readonly plan: PlannedChanges
  readonly reason?: 'destructive-delete'
  readonly reasonLabel?: string
  readonly selectionWarning?: string
}

/** 消息流条目(视图模型):用户指令 / Agent 思考过程 / Agent 流式文本 / Runtime 错误。 */
export type ChatEntry =
  | {
      readonly kind: 'user'
      readonly id: string
      readonly turnId?: string
      readonly text: string
      readonly images?: readonly AgentImage[]
    }
  | {
      readonly kind: 'agent-thinking'
      readonly id: string
      readonly turnId?: string
      readonly text: string
      readonly done: boolean
      readonly startedAt?: number
      readonly durationMs?: number
    }
  | {
      readonly kind: 'agent-text'
      readonly id: string
      readonly turnId?: string
      readonly text: string
      /** text-done 是否已定型(未定型时渲染流式光标) */
      readonly done: boolean
    }
  | {
      readonly kind: 'error'
      readonly id: string
      readonly turnId?: string
      readonly message: string
      readonly retryable: boolean
      readonly appliedTransactions?: number
    }

/** 执行记录条目(视图模型,渲染时按 episode 分组)。 */
export interface ExecutionRecordEntry {
  readonly callId: string
  readonly toolName: string
  readonly episode: string
  readonly turnId?: string
  /** 同轮重试比对与搜索词提取共用原始引用，不显示完整参数。 */
  readonly input?: Readonly<Record<string, unknown>>
  /** 入参摘要(JSON 截断展示) */
  readonly inputSummary: string
  readonly status: 'running' | 'success' | 'failure'
  /** 当前 turn 内的模型 step(从 1 开始) */
  readonly step?: number
  /** 工具执行耗时(毫秒) */
  readonly durationMs?: number
  /** 执行结果(status 离开 running 后填充) */
  readonly result?: ToolExecutionResult
}
