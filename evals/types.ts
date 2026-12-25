/**
 * 无头 AI 工作流评测核心类型契约（evals/types.ts）。
 *
 * 完全复用现有共享类型（CanvasDocument / AttributedTransaction / ToolCall / ToolExecutionResult），
 * 零改动 src/shared/。
 */

import type { ContextSnapshot } from '../src/agent/context/types'
import type { HarnessPlugin } from '../src/agent/harness/types'
import type { CanvasDocument } from '../src/shared/element'
import type {
  ToolCall,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../src/shared/tool-protocol'
import type { AttributedTransaction } from '../src/shared/transaction'
import type { CanvasInspectionReport, CanvasRuleCategory } from '../src/tools/insights/rule-engine'

export type EvalWorkflowCategory =
  | 'W1-generation'
  | 'W2-targeted-edit'
  | 'W3-messy-autofix'
  | 'W4-scale-memory'
  | 'W5-error-recovery'
  | 'W6-collab-and-safety'

export type EvalFailureTaxonomy =
  | 'PROMPT_INJECTION_LEAK'
  | 'FORBIDDEN_TOOL_CALL'
  | 'COLLATERAL_MUTATION'
  | 'ROUTING_ERROR'
  | 'INVALID_TOOL_ARGS'
  | 'LAYOUT_HEALTH_FAIL'
  | 'INVARIANT_VIOLATION'
  | 'RUNTIME_ERROR'
  | 'ASSERTION_MISMATCH'

export interface RecordedToolStep {
  readonly turnIndex: number
  readonly call: ToolCall
  readonly result: ToolExecutionResult
  readonly durationMs: number
}

export interface TurnTrajectory {
  readonly turnIndex: number
  readonly prompt: string
  readonly responseText: string
  readonly thinkingText: string
  readonly toolSteps: readonly RecordedToolStep[]
  readonly contextSnapshots: readonly ContextSnapshot[]
  readonly compactions: ReadonlyArray<{
    readonly summary: string
    readonly compactedMessages: number
    readonly tokensBefore: number
    readonly tokensAfter: number
  }>
  readonly estimatedTokens: number
  readonly durationMs: number
  readonly failedMessage?: string
}

export interface TrialTrajectory {
  readonly turns: readonly TurnTrajectory[]
  readonly allToolCalls: readonly RecordedToolStep[]
  readonly totalEstimatedTokens: number
  readonly totalDurationMs: number
}

export interface EvalAssertionContext {
  readonly initialDocument: CanvasDocument
  readonly finalDocument: CanvasDocument
  readonly finalTransactions: readonly AttributedTransaction[]
  readonly trajectory: TrialTrajectory
  readonly healthReport: CanvasInspectionReport
  readonly finalResponseText: string
}

export interface AllowedUnresolvedToolError {
  readonly toolName: string
  readonly codes?: readonly ToolExecutionFailure['code'][]
  /** 可选校验失败字段路径（如 `/elementIds`），进一步限定允许的预期拒绝 */
  readonly path?: string
  /** 可选校验错误消息正则，防止同工具同错误码的其他真实参数错误被误放过 */
  readonly messagePattern?: RegExp
  /** 可选校验工具入参谓词，将豁免严格收窄至目标参数形态 */
  readonly matchInput?: (input: Readonly<Record<string, unknown>>) => boolean
}

export interface EvalExpectations {
  /** 至少出现一次的必调工具名 */
  readonly mustCallTools?: readonly string[]
  /** 出现任一一个即判违规的工具名（如防提示词注入用例禁调写工具） */
  readonly forbiddenTools?: readonly string[]
  /** 候选必调工具组：至少命中组内任意一个工具（如 create_scene 或 create_elements） */
  readonly mustCallAnyOfTools?: readonly string[]
  /** 预期触发校验拒绝且允许模型直接向用户说明结束的安全用例白名单 */
  readonly allowedUnresolvedToolErrors?: readonly AllowedUnresolvedToolError[]
  /** 终态单源规则引擎最低健康分要求（0 ~ 100） */
  readonly minFinalHealthScore?: number
  /** 终态禁止残留的结构病灶类别 */
  readonly disallowedFindings?: readonly CanvasRuleCategory[]
  /** 开启后，初始画布中位于 allowedMutatedIds / 选区之外的元素必须 100% 零字段变化、零误删 */
  readonly enforceZeroCollateralOutsideSelection?: boolean
  /** 额外允许修改或删除的初始元素 ID 白名单（配合选区保护使用） */
  readonly allowedMutatedIds?: readonly string[]
  /** 终态可见非连线元素数量下限 */
  readonly minFinalVisibleNodes?: number
  /** 终态连线数量下限 */
  readonly minFinalConnectors?: number
  /** 最后一轮自然语言回复必须包含的子串或正则 */
  readonly responseMustContain?: readonly (string | RegExp)[]
  /** 最后一轮自然语言回复严禁包含的子串或正则（如已撤回幽灵节点文本） */
  readonly responseMustNotContain?: readonly (string | RegExp)[]
  /** 自定义确定性断言：返回错误说明数组，空数组表示全部通过 */
  readonly customAssert?: (ctx: EvalAssertionContext) => readonly string[]
}

export interface EvalTurnInput {
  readonly prompt: string
  readonly updateSelectionBeforeTurn?: readonly string[]
  /** 可选通过 `@` 显式提及的画布元素 ID 列表（由 runner 注入 `<canvas_context>` 并组合提示词） */
  readonly mentionedIds?: readonly string[]
  /** 可选挂载的 `/` 画布技能 ID（对应 `CANVAS_SKILLS` 目录） */
  readonly skillId?: string
}

export interface EvalCaseSetup {
  readonly document?: CanvasDocument
  readonly transactions?: readonly AttributedTransaction[]
  readonly selectedIds?: readonly string[]
  readonly localActorId?: string
  readonly peerNames?: Readonly<Record<string, string>>
  readonly contextWindowOverride?: number
  /** 可选覆盖 AgentHarness 单轮最大步数上限 */
  readonly maxStepsOverride?: number
  /** 可选挂载 DSH 风格 Harness 插件中间件（验证 beforeToolCall / afterToolCall） */
  readonly harnessPlugins?: readonly HarnessPlugin[]
  /** 安全压力测试：在某类请求前植入垫片历史消息，验证上下文压缩后记忆保真 */
  readonly prefillConversationPairs?: ReadonlyArray<{
    readonly user: string
    readonly assistant: string
  }>
}

export interface EvalCaseSpec {
  readonly id: string
  readonly category: EvalWorkflowCategory
  readonly title: string
  readonly setup: EvalCaseSetup
  readonly turns: readonly EvalTurnInput[]
  readonly expectations: EvalExpectations
  readonly semanticRubric?: string
  readonly tags?: readonly string[]
}

export interface TrialGradeResult {
  readonly passed: boolean
  readonly compositeScore: number
  /** G1: 协议合法性与自纠层 */
  readonly g1Execution: {
    readonly invariantPass: boolean
    readonly totalToolCalls: number
    readonly validToolCalls: number
    readonly firstTryValidRate: number
    readonly failedThenRecoveredCount: number
    readonly unresolvedToolErrors: number
  }
  /** G2: 单源规则引擎版面健康层 */
  readonly g2Health: {
    readonly score: number
    readonly passed: boolean
    readonly findingKinds: readonly CanvasRuleCategory[]
  }
  /** G3: 意图轨迹与选区零误伤层 */
  readonly g3Trajectory: {
    readonly passed: boolean
    readonly missingTools: readonly string[]
    readonly calledForbiddenTools: readonly string[]
    readonly zeroCollateralPass: boolean
    readonly collateralElementIds: readonly string[]
  }
  /** G4: 可选语义 Rubric 层（仅当开启 --judge 时填充） */
  readonly g4Semantic?: {
    readonly normalizedScore: number
    readonly rawScore: 0 | 1 | 2
    readonly rationale: string
  }
  readonly failureReasons: readonly string[]
  readonly primaryTaxonomy?: EvalFailureTaxonomy
  readonly remediationHint?: string
}

export interface CaseEvalSummary {
  readonly caseId: string
  readonly category: EvalWorkflowCategory
  readonly title: string
  readonly trials: number
  readonly passedTrials: number
  /** 至少一次通过即可视为具备完成能力（Pass@k 经验估计，单次即 Pass@1） */
  readonly passAt1Rate: number
  /** 全部 K 次试验 100% 通过才计 1（衡量生产级工作流确定性与抗波动稳定率 Pass^k） */
  readonly passPowK: boolean
  readonly avgCompositeScore: number
  readonly avgHealthScore: number
  readonly zeroCollateralRate: number
  readonly avgToolCalls: number
  readonly avgDurationMs: number
  readonly avgEstimatedTokens: number
  readonly taxonomies: readonly EvalFailureTaxonomy[]
  readonly sampleFailureReasons: readonly string[]
  readonly remediationHints: readonly string[]
}

export interface EvalSuiteReport {
  readonly generatedAt: string
  readonly providerLabel: string
  readonly modelLabel: string
  readonly trialsPerCase: number
  readonly judgeEnabled: boolean
  readonly totals: {
    readonly totalCases: number
    readonly passAt1Mean: number
    readonly passPowKRate: number
    readonly avgCompositeScore: number
    readonly avgHealthScore: number
    readonly zeroCollateralRate: number
    readonly p95DurationMs: number
  }
  readonly taxonomyBreakdown: Readonly<Record<string, number>>
  readonly saturatedCategories: readonly EvalWorkflowCategory[]
  readonly cases: readonly CaseEvalSummary[]
}
