/**
 * 无头 AI 工作流评测运行器（evals/runner.ts）。
 *
 * 在纯 Node 环境直接组装真实 CanvasStore + BuiltinToolRegistry + AgentHarness，
 * 支持确定性 Mock 规划器及真实线上供应商（OpenAI 兼容 / DeepSeek / Anthropic），
 * 自动聚合 Pass@1、Pass^k、平均健康分、选区零误伤率、P95 耗时、失败根因分类与饱和类别检测。
 */

import { createContextSnapshot, resolveCanvasContextBudget } from '../src/agent/context'
import { estimateJsonTokens, estimateTokens } from '../src/agent/context/tokens'
import { AgentHarness } from '../src/agent/harness'
import { createAnthropicProvider, createOpenAICompatibleProvider } from '../src/agent/runtime'
import { AgentSession, SessionRecorder } from '../src/agent/session'
import { buildSessionHistory } from '../src/agent/session/history'
import {
  composePromptWithContext,
  findCanvasSkill,
  type MentionedElementRef,
} from '../src/agent/skills/catalog'
import { createAppAssembly } from '../src/app/assembly'
import { createCanvasStore, hydrateStoreTransactions } from '../src/canvas'
import type {
  AgentHistoryMessage,
  AgentRuntimeProvider,
  RuntimeConfig,
} from '../src/shared/agent-runtime'
import { createEmptyCanvasDocument, type CanvasDocument } from '../src/shared/element'
import type { CanvasStore } from '../src/shared/store'
import { createBuiltinToolRegistry } from '../src/tools/builtin'
import { gradeTrial, type SemanticJudgeFn } from './graders'
import { EvalTraceCollector } from './tracer'
import type {
  CaseEvalSummary,
  EvalCaseSpec,
  EvalFailureTaxonomy,
  EvalSuiteReport,
  EvalWorkflowCategory,
  TrialGradeResult,
} from './types'

class MemoryEvalStorage implements Storage {
  private readonly data = new Map<string, string>()
  get length(): number {
    return this.data.size
  }
  clear(): void {
    this.data.clear()
  }
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
}

export interface EvalRunnerConfig {
  readonly providerLabel: string
  readonly modelLabel: string
  readonly runtimeProvider?: AgentRuntimeProvider
  readonly runtimeConfig?: RuntimeConfig
  readonly trialsPerCase?: number
  readonly judgeFn?: SemanticJudgeFn
}

function deepCloneDoc(doc: CanvasDocument): CanvasDocument {
  return JSON.parse(JSON.stringify(doc)) as CanvasDocument
}

function percentile95(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1))
  return Math.round(sorted[idx] ?? 0)
}

const DEFAULT_EVAL_OUTPUT_TOKENS = 2_048
const REAL_PROVIDER_TURN_RESERVE_TOKENS = 2_400

let cachedBuiltinToolsTokens: number | undefined

function getBuiltinToolsTokens(): number {
  if (cachedBuiltinToolsTokens === undefined) {
    cachedBuiltinToolsTokens = estimateJsonTokens(createBuiltinToolRegistry().list())
  }
  return cachedBuiltinToolsTokens
}

/**
 * 在无头 Node 评测中，将内置工具发出的相对 `/api/*` 请求透明重写到本地代理 origin，
 * 避免 Node fetch 报 `Failed to parse URL`，并在回调结束或异常时保证恢复原 `globalThis.fetch`。
 */
export async function withRelativeApiFetchOrigin<T>(
  proxyOrigin: string | undefined,
  run: () => Promise<T>,
): Promise<T> {
  const normalizedOrigin = proxyOrigin?.trim().replace(/\/+$/u, '')
  if (normalizedOrigin === undefined || normalizedOrigin === '') {
    return run()
  }
  const originalFetch = globalThis.fetch
  const wrappedFetch: typeof fetch = (input, init) => {
    if (typeof input === 'string' && input.startsWith('/') && !input.startsWith('//')) {
      return originalFetch(`${normalizedOrigin}${input}`, init)
    }
    return originalFetch(input, init)
  }
  globalThis.fetch = wrappedFetch
  try {
    return await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

/**
 * 为真实在线 provider 计算小窗口压测用例的最小可行 contextWindow 下限：
 * Mock 模式不计工具 Schema 体积，保持原 override 不变；
 * 真实模式会计入系统提示词与 16 个内置工具 Schema 固定开销，防止第 0 步直接超预算崩溃，
 * 同时保留紧凑窗口以真实触发大画布上下文裁剪与长历史压缩。
 */
export function resolveEvalContextWindow(options: {
  readonly override?: number
  readonly isRealProvider: boolean
  readonly store: CanvasStore
  readonly localActorId?: string
  readonly peerNames?: Readonly<Record<string, string>>
}): number | undefined {
  const { override, isRealProvider, store, localActorId, peerNames } = options
  if (override === undefined) return undefined
  if (!isRealProvider) return override
  const tightSnapshot = createContextSnapshot(store, {
    ...resolveCanvasContextBudget(override),
    ...(localActorId !== undefined ? { localActorIds: localActorId } : {}),
    ...(peerNames !== undefined ? { peerNames } : {}),
  })
  const fixedTokens = estimateTokens(tightSnapshot.text) + getBuiltinToolsTokens()
  const minWindow = fixedTokens + DEFAULT_EVAL_OUTPUT_TOKENS + REAL_PROVIDER_TURN_RESERVE_TOKENS
  return Math.max(override, minWindow)
}

export async function runSingleTrial(
  caseSpec: EvalCaseSpec,
  config: EvalRunnerConfig,
): Promise<{
  readonly grade: TrialGradeResult
  readonly toolCallCount: number
  readonly durationMs: number
  readonly estimatedTokens: number
}> {
  const seedDoc = deepCloneDoc(
    caseSpec.setup.document ?? createEmptyCanvasDocument({ id: `eval-${caseSpec.id}` }),
  )
  const store = createCanvasStore(seedDoc)
  if (caseSpec.setup.transactions !== undefined && caseSpec.setup.transactions.length > 0) {
    hydrateStoreTransactions(store, caseSpec.setup.transactions)
  }
  if (caseSpec.setup.selectedIds !== undefined) {
    store.setSelection(caseSpec.setup.selectedIds)
  }

  const initialSnapshotDoc = deepCloneDoc(store.getDocument())
  const session = new AgentSession(`eval-session-${caseSpec.id}`, new MemoryEvalStorage())
  const recorder = new SessionRecorder(session)
  const tracer = new EvalTraceCollector()

  const prefillHistory: AgentHistoryMessage[] = []
  for (const pair of caseSpec.setup.prefillConversationPairs ?? []) {
    prefillHistory.push({ role: 'user', content: pair.user })
    prefillHistory.push({ role: 'assistant', content: pair.assistant })
  }

  const localActorId = caseSpec.setup.localActorId ?? 'eval-local-user'
  const effectiveContextWindow = resolveEvalContextWindow({
    override: caseSpec.setup.contextWindowOverride,
    isRealProvider: config.runtimeProvider !== undefined,
    store,
    localActorId,
    peerNames: caseSpec.setup.peerNames,
  })
  const runtimeConfig: RuntimeConfig = {
    ...config.runtimeConfig,
    ...(effectiveContextWindow !== undefined ? { contextWindow: effectiveContextWindow } : {}),
  }

  let activeMentionedIds: readonly string[] = []
  const { panelDeps } = createAppAssembly(store, {
    ...(config.runtimeProvider !== undefined ? { runtimeProvider: config.runtimeProvider } : {}),
    runtimeConfig,
    getLocalActorIds: () => localActorId,
    getPeerNames: () => caseSpec.setup.peerNames,
    getMentionedIds: () => activeMentionedIds,
  })

  const harness = new AgentHarness({
    runtime: panelDeps.runtime,
    executeTool: panelDeps.executeTool,
    guardToolCall: panelDeps.guardToolCall,
    context: panelDeps.context,
    history: () => [...prefillHistory, ...buildSessionHistory(session.surfaceEvents())],
    ...(caseSpec.setup.maxStepsOverride !== undefined
      ? { maxSteps: caseSpec.setup.maxStepsOverride }
      : {}),
    plugins: [
      recorder,
      tracer,
      ...(panelDeps.plugins ?? []),
      ...(caseSpec.setup.harnessPlugins ?? []),
    ],
  })

  for (const turn of caseSpec.turns) {
    if (turn.updateSelectionBeforeTurn !== undefined) {
      store.setSelection(turn.updateSelectionBeforeTurn)
    }
    activeMentionedIds = turn.mentionedIds ?? []
    const currentElements = store.getDocument().elements
    const mentionedRefs: MentionedElementRef[] = activeMentionedIds
      .map((id) => currentElements[id])
      .filter((el): el is NonNullable<typeof el> => el !== undefined)
      .map((el) => ({
        id: el.id,
        type: el.type,
        label:
          el.type === 'scene'
            ? el.title
            : el.type === 'image'
              ? el.alt || '图片'
              : 'text' in el && typeof el.text === 'string' && el.text.trim() !== ''
                ? el.text.trim()
                : el.type,
      }))
    const skill = findCanvasSkill(turn.skillId)
    const effectivePrompt =
      skill !== undefined || mentionedRefs.length > 0
        ? composePromptWithContext({
            text: turn.prompt,
            skill: skill ?? null,
            mentionedElements: mentionedRefs,
          })
        : turn.prompt

    tracer.beginExpectedTurn(effectivePrompt)
    try {
      for await (const _event of harness.send(effectivePrompt)) {
        void _event
      }
    } finally {
      activeMentionedIds = []
    }
    tracer.finalizeCurrentTurn()
  }

  const trajectory = tracer.buildTrajectory()
  const finalSnap = store.getSnapshot()
  const grade = await gradeTrial({
    caseSpec,
    initialDocument: initialSnapshotDoc,
    finalDocument: finalSnap.document,
    finalTransactions: finalSnap.transactions,
    trajectory,
    judgeFn: config.judgeFn,
  })

  return {
    grade,
    toolCallCount: trajectory.allToolCalls.length,
    durationMs: trajectory.totalDurationMs,
    estimatedTokens: trajectory.totalEstimatedTokens,
  }
}

export async function runEvalSuite(
  cases: readonly EvalCaseSpec[],
  config: EvalRunnerConfig,
): Promise<EvalSuiteReport> {
  const k = Math.max(1, config.trialsPerCase ?? 1)
  const summaries: CaseEvalSummary[] = []
  const allTrialDurations: number[] = []
  const taxonomyCounts = new Map<EvalFailureTaxonomy, number>()

  for (const caseSpec of cases) {
    const trialRuns = []
    for (let t = 0; t < k; t += 1) {
      const outcome = await runSingleTrial(caseSpec, config)
      trialRuns.push(outcome)
      allTrialDurations.push(outcome.durationMs)
      if (!outcome.grade.passed && outcome.grade.primaryTaxonomy !== undefined) {
        taxonomyCounts.set(
          outcome.grade.primaryTaxonomy,
          (taxonomyCounts.get(outcome.grade.primaryTaxonomy) ?? 0) + 1,
        )
      }
    }

    const passedTrials = trialRuns.filter((r) => r.grade.passed).length
    const passAt1Rate = passedTrials / k
    const passPowK = passedTrials === k
    const avgCompositeScore = trialRuns.reduce((s, r) => s + r.grade.compositeScore, 0) / k
    const avgHealthScore = trialRuns.reduce((s, r) => s + r.grade.g2Health.score, 0) / k
    const zeroCollateralRate =
      trialRuns.filter((r) => r.grade.g3Trajectory.zeroCollateralPass).length / k
    const avgToolCalls = trialRuns.reduce((s, r) => s + r.toolCallCount, 0) / k
    const avgDurationMs = trialRuns.reduce((s, r) => s + r.durationMs, 0) / k
    const avgEstimatedTokens = trialRuns.reduce((s, r) => s + r.estimatedTokens, 0) / k

    const taxonomies = [
      ...new Set(
        trialRuns
          .map((r) => r.grade.primaryTaxonomy)
          .filter((item): item is EvalFailureTaxonomy => item !== undefined),
      ),
    ]
    const sampleFailureReasons = [
      ...new Set(trialRuns.flatMap((r) => r.grade.failureReasons)),
    ].slice(0, 4)
    const remediationHints = [
      ...new Set(
        trialRuns
          .map((r) => r.grade.remediationHint)
          .filter((item): item is string => item !== undefined),
      ),
    ]

    summaries.push({
      caseId: caseSpec.id,
      category: caseSpec.category,
      title: caseSpec.title,
      trials: k,
      passedTrials,
      passAt1Rate: Number(passAt1Rate.toFixed(4)),
      passPowK,
      avgCompositeScore: Number(avgCompositeScore.toFixed(4)),
      avgHealthScore: Number(avgHealthScore.toFixed(2)),
      zeroCollateralRate: Number(zeroCollateralRate.toFixed(4)),
      avgToolCalls: Number(avgToolCalls.toFixed(2)),
      avgDurationMs: Math.round(avgDurationMs),
      avgEstimatedTokens: Math.round(avgEstimatedTokens),
      taxonomies,
      sampleFailureReasons,
      remediationHints,
    })
  }

  const totalCases = summaries.length || 1
  const passAt1Mean = summaries.reduce((s, c) => s + c.passAt1Rate, 0) / totalCases
  const passPowKRate = summaries.filter((c) => c.passPowK).length / totalCases
  const avgCompositeScore = summaries.reduce((s, c) => s + c.avgCompositeScore, 0) / totalCases
  const avgHealthScore = summaries.reduce((s, c) => s + c.avgHealthScore, 0) / totalCases
  const zeroCollateralRate = summaries.reduce((s, c) => s + c.zeroCollateralRate, 0) / totalCases

  // 检测已达到 Pass^k >= 95% 的饱和工作流类别，提示可启用 perturb 算子升级难度
  const byCategory = new Map<EvalWorkflowCategory, CaseEvalSummary[]>()
  for (const item of summaries) {
    const bucket = byCategory.get(item.category) ?? []
    bucket.push(item)
    byCategory.set(item.category, bucket)
  }
  const saturatedCategories: EvalWorkflowCategory[] = []
  for (const [category, list] of byCategory.entries()) {
    const catPassPowK = list.filter((item) => item.passPowK).length / list.length
    if (catPassPowK >= 0.95) {
      saturatedCategories.push(category)
    }
  }

  const taxonomyBreakdown: Record<string, number> = {}
  for (const [tax, count] of taxonomyCounts.entries()) {
    taxonomyBreakdown[tax] = count
  }

  return {
    generatedAt: new Date().toISOString(),
    providerLabel: config.providerLabel,
    modelLabel: config.modelLabel,
    trialsPerCase: k,
    judgeEnabled: Boolean(config.judgeFn),
    totals: {
      totalCases: summaries.length,
      passAt1Mean: Number(passAt1Mean.toFixed(4)),
      passPowKRate: Number(passPowKRate.toFixed(4)),
      avgCompositeScore: Number(avgCompositeScore.toFixed(4)),
      avgHealthScore: Number(avgHealthScore.toFixed(2)),
      zeroCollateralRate: Number(zeroCollateralRate.toFixed(4)),
      p95DurationMs: percentile95(allTrialDurations),
    },
    taxonomyBreakdown,
    saturatedCategories,
    cases: summaries,
  }
}

export function buildProviderFromOptions(options: {
  readonly provider: 'mock' | 'openai-compatible' | 'anthropic'
  readonly proxyBaseOrigin?: string
}): AgentRuntimeProvider | undefined {
  if (options.provider === 'mock') {
    return undefined
  }
  const origin = options.proxyBaseOrigin ?? 'http://127.0.0.1:8787'
  if (options.provider === 'openai-compatible') {
    return createOpenAICompatibleProvider({ baseURL: `${origin}/api/openai` })
  }
  return createAnthropicProvider({ baseURL: `${origin}/api/anthropic` })
}

export function renderEvalReportMarkdown(report: EvalSuiteReport): string {
  const k = report.trialsPerCase
  const lines: string[] = [
    `# Agent 工作流评测报告（${report.providerLabel} · ${report.modelLabel}）`,
    '',
    `- 生成时间：\`${report.generatedAt}\``,
    `- 每题独立试验次数：$K = ${k}$ · 评分模式：${report.judgeEnabled ? 'G1~G4 全量四层（含语义 Judge）' : 'G1~G3 确定性代码与规则引擎裁判（零额外 Token 消耗）'}`,
    '',
    '## 一、核心总览指标',
    '',
    '| 评测总题数 | Pass@1 均值 | Pass^' +
      k +
      ' 稳定通过率 | 平均综合得分 | 终态平均健康分 | 选区零误伤率 | 单次 P95 耗时 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    `| ${report.totals.totalCases} | ${(report.totals.passAt1Mean * 100).toFixed(1)}% | ${(report.totals.passPowKRate * 100).toFixed(1)}% | ${(report.totals.avgCompositeScore * 100).toFixed(1)} | ${report.totals.avgHealthScore.toFixed(1)} / 100 | ${(report.totals.zeroCollateralRate * 100).toFixed(1)}% | ${report.totals.p95DurationMs} ms |`,
    '',
  ]

  if (Object.keys(report.taxonomyBreakdown).length > 0) {
    lines.push('## 二、失败根因聚类统计（Failure Taxonomy）', '')
    lines.push('| 根因分类标签 | 出现频次 |')
    lines.push('| --- | --- |')
    for (const [tax, count] of Object.entries(report.taxonomyBreakdown)) {
      lines.push(`| \`${tax}\` | ${count} |`)
    }
    lines.push('')
  }

  if (report.saturatedCategories.length > 0) {
    lines.push(
      `> **饱和提示**：以下工作流类别 \`Pass^${k}\` 已达 $\\ge 95\\%$：\`${report.saturatedCategories.join('`, `')}\`。可添加 \`--perturb\` 参数自动注入背景噪点与长历史压缩生成进阶压力题。`,
      '',
    )
  }

  lines.push('## 三、逐题得分明细', '')
  lines.push(
    `| 用例 ID | 类别 | 标题 | 通过 (${k}次) | Pass^${k} | 健康分 | 零误伤 | 工具步数 | 根因/备注 |`,
  )
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const item of report.cases) {
    const note =
      item.taxonomies.length > 0
        ? `${item.taxonomies.join(', ')}: ${item.sampleFailureReasons[0] ?? ''}`
        : 'OK'
    lines.push(
      `| \`${item.caseId}\` | ${item.category} | ${item.title} | ${item.passedTrials}/${item.trials} | ${item.passPowK ? 'PASS' : 'FAIL'} | ${item.avgHealthScore.toFixed(0)} | ${(item.zeroCollateralRate * 100).toFixed(0)}% | ${item.avgToolCalls.toFixed(1)} | ${note} |`,
    )
  }
  lines.push('')
  return lines.join('\n')
}
