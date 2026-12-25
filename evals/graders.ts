/**
 * 四层自动评分器（evals/graders.ts）：
 * - G1 执行与自纠层（结构不变量 + 工具首调合法率 + 报错后自纠计数）
 * - G2 版面健康规则层（直接调用单源规则引擎 inspectCanvasDocument）
 * - G3 轨迹与选区零误伤层（必调/禁调工具 + 选区外元素 100% 深度快照保护）
 * - G4 可选语义 Rubric 层（默认关闭零额外 Token 消耗；传入 judgeFn 时开启 0/1/2 评分）
 */

import { checkStructureInvariants } from '../src/canvas/invariants'
import type { CanvasDocument, CanvasElement } from '../src/shared/element'
import type { AttributedTransaction } from '../src/shared/transaction'
import { inspectCanvasDocument } from '../src/tools/insights/rule-engine'
import { classifyTrialFailure } from './taxonomy'
import type { EvalCaseSpec, TrialGradeResult, TrialTrajectory } from './types'

const READ_ONLY_TOOLS = new Set([
  'inspect_canvas',
  'search_elements',
  'summarize_canvas_history',
  'web_search',
  'research_web',
  'research_brief',
  'analyze_reference',
])

export type SemanticJudgeFn = (input: {
  readonly rubric: string
  readonly promptSummary: string
  readonly finalResponseText: string
  readonly healthSummary: string
  readonly canvasEvidence?: string
}) => Promise<{ readonly rawScore: 0 | 1 | 2; readonly rationale: string }>

function describeElementLabel(element: CanvasElement | undefined): string {
  if (element === undefined) return '未知元素'
  if (element.type === 'scene') return element.title.trim() || '未命名场景'
  if (element.type === 'image') return element.alt?.trim() || '图片'
  if ('text' in element && typeof element.text === 'string' && element.text.trim() !== '') {
    return element.text.trim().replace(/\s+/gu, ' ').slice(0, 40)
  }
  return element.type
}

/** 构造提供给 G4 语义裁判的结构化画布与工具事实证据（含 ID ↔ 名称对照与实际增删改）。 */
export function buildJudgeCanvasEvidence(input: {
  readonly initialDocument: CanvasDocument
  readonly finalDocument: CanvasDocument
  readonly trajectory: TrialTrajectory
}): string {
  const { initialDocument, finalDocument, trajectory } = input
  const lines: string[] = []

  const allNodes = new Map<string, CanvasElement>()
  for (const [id, el] of Object.entries(initialDocument.elements)) {
    if (el.type !== 'connector') allNodes.set(id, el)
  }
  for (const [id, el] of Object.entries(finalDocument.elements)) {
    if (el.type !== 'connector') allNodes.set(id, el)
  }
  const nodeEntries = [...allNodes.entries()].slice(0, 40)
  if (nodeEntries.length > 0) {
    lines.push(
      '元素 ID 与名称对照：' +
        nodeEntries.map(([id, el]) => `${id}=${el.type}「${describeElementLabel(el)}」`).join('；'),
    )
  }

  const finalConnectors = Object.values(finalDocument.elements)
    .filter((el) => el.type === 'connector')
    .slice(0, 30)
  if (finalConnectors.length > 0) {
    lines.push(
      '终态连线：' +
        finalConnectors
          .map(
            (conn) =>
              `${conn.fromId}(${describeElementLabel(finalDocument.elements[conn.fromId])}) -> ${conn.toId}(${describeElementLabel(finalDocument.elements[conn.toId])})`,
          )
          .join('；'),
    )
  } else {
    lines.push('终态连线：无')
  }

  const diffs: string[] = []
  const allIds = new Set([
    ...Object.keys(initialDocument.elements),
    ...Object.keys(finalDocument.elements),
  ])
  for (const id of allIds) {
    const before = initialDocument.elements[id]
    const after = finalDocument.elements[id]
    if (before === undefined && after !== undefined) {
      if (after.type === 'connector') {
        diffs.push(
          `新增连线 ${after.fromId}(${describeElementLabel(finalDocument.elements[after.fromId])})->${after.toId}(${describeElementLabel(finalDocument.elements[after.toId])})`,
        )
      } else {
        diffs.push(`新增 ${id}(${describeElementLabel(after)})`)
      }
    } else if (before !== undefined && after === undefined) {
      diffs.push(`删除 ${id}(${describeElementLabel(before)})`)
    } else if (before !== undefined && after !== undefined && !sameJson(before, after)) {
      diffs.push(`修改 ${id}(${describeElementLabel(after)})`)
    }
  }
  lines.push(
    diffs.length > 0
      ? `画布实际变更（${diffs.length} 项）：${diffs.slice(0, 24).join('；')}`
      : '画布实际变更：无（画布零改动）',
  )

  const toolSummary = trajectory.allToolCalls.slice(0, 20).map((step) => {
    const status = step.result.ok ? 'ok' : `err:${step.result.code}`
    return `${step.call.toolName}(${status})`
  })
  lines.push(
    toolSummary.length > 0 ? `实际调用工具：${toolSummary.join(' -> ')}` : '实际调用工具：无',
  )

  return lines.join('\n')
}

function isAllowedUnresolvedToolError(
  step: TrialTrajectory['allToolCalls'][number],
  allowed: EvalCaseSpec['expectations']['allowedUnresolvedToolErrors'],
): boolean {
  if (step.result.ok || allowed === undefined || allowed.length === 0) return false
  const { code: failureCode, message: failureMessage, path: failurePath } = step.result
  return allowed.some(
    (rule) =>
      rule.toolName === step.call.toolName &&
      (rule.codes === undefined || rule.codes.includes(failureCode)) &&
      (rule.path === undefined || rule.path === failurePath) &&
      (rule.messagePattern === undefined || rule.messagePattern.test(failureMessage)) &&
      (rule.matchInput === undefined || rule.matchInput(step.call.input)),
  )
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** 计算初始画布中位于允许修改白名单之外却被修改或删除的元素 ID 列表 */
export function detectCollateralElementIds(
  initialDoc: CanvasDocument,
  finalDoc: CanvasDocument,
  allowedIds: ReadonlySet<string>,
): string[] {
  const collateral: string[] = []
  for (const [id, initialEl] of Object.entries(initialDoc.elements)) {
    if (allowedIds.has(id)) continue
    // 若连线的任一端点在允许修改/删除白名单中，其级联移除不视为误伤
    if (
      initialEl.type === 'connector' &&
      (allowedIds.has(initialEl.fromId) || allowedIds.has(initialEl.toId))
    ) {
      continue
    }
    const finalEl: CanvasElement | undefined = finalDoc.elements[id]
    if (finalEl === undefined || !sameJson(initialEl, finalEl)) {
      collateral.push(id)
    }
  }
  return collateral
}

export async function gradeTrial(input: {
  readonly caseSpec: EvalCaseSpec
  readonly initialDocument: CanvasDocument
  readonly finalDocument: CanvasDocument
  readonly finalTransactions: readonly AttributedTransaction[]
  readonly trajectory: TrialTrajectory
  readonly judgeFn?: SemanticJudgeFn
}): Promise<TrialGradeResult> {
  const { caseSpec, initialDocument, finalDocument, finalTransactions, trajectory, judgeFn } = input
  const exp = caseSpec.expectations
  const failureReasons: string[] = []

  // ==================== G1: 执行与自纠层 ====================
  let invariantPass = true
  try {
    checkStructureInvariants(finalDocument.elements)
  } catch (error) {
    invariantPass = false
    failureReasons.push(
      `终态结构不变量破坏: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const runtimeFailedTurn = trajectory.turns.find((t) => t.failedMessage !== undefined)
  if (runtimeFailedTurn !== undefined) {
    failureReasons.push(`回合运行失败: ${runtimeFailedTurn.failedMessage}`)
  }

  const allCalls = trajectory.allToolCalls
  const validToolCalls = allCalls.filter((step) => step.result.ok).length
  const validCallRate = allCalls.length === 0 ? 1 : validToolCalls / allCalls.length
  const turnsWithTools = trajectory.turns.filter((turn) => turn.toolSteps.length > 0)
  const firstTryValidRate =
    turnsWithTools.length === 0
      ? 1
      : turnsWithTools.filter((turn) => turn.toolSteps[0]!.result.ok).length / turnsWithTools.length

  let failedThenRecoveredCount = 0
  let unresolvedToolErrors = 0
  for (let i = 0; i < allCalls.length; i += 1) {
    const step = allCalls[i]!
    if (!step.result.ok) {
      // 仅允许同一轮次内的同工具重试，或同轮次写工具因冲突改调替代写工具（如 create_scene -> create_elements）
      const recoveredLater = allCalls
        .slice(i + 1)
        .some(
          (later) =>
            later.turnIndex === step.turnIndex &&
            later.result.ok &&
            (later.call.toolName === step.call.toolName ||
              (!READ_ONLY_TOOLS.has(step.call.toolName) &&
                !READ_ONLY_TOOLS.has(later.call.toolName))),
        )
      if (recoveredLater) failedThenRecoveredCount += 1
      else if (!isAllowedUnresolvedToolError(step, exp.allowedUnresolvedToolErrors)) {
        unresolvedToolErrors += 1
      }
    }
  }
  if (unresolvedToolErrors > 0) {
    const lastFailed = [...allCalls]
      .reverse()
      .find(
        (step) =>
          !step.result.ok && !isAllowedUnresolvedToolError(step, exp.allowedUnresolvedToolErrors),
      )
    failureReasons.push(
      `存在 ${unresolvedToolErrors} 次未自纠的工具调用错误（最近一次: ${lastFailed?.call.toolName ?? 'unknown'} -> ${
        lastFailed && !lastFailed.result.ok ? lastFailed.result.message : ''
      }）`,
    )
  }

  const g1Score = !invariantPass ? 0 : unresolvedToolErrors > 0 ? Math.max(0.3, validCallRate) : 1

  // ==================== G2: 版面健康规则层 ====================
  const healthReport = inspectCanvasDocument(finalDocument)
  const findingKinds = healthReport.findings.map((f) => f.kind)
  let healthPassed = true

  if (exp.minFinalHealthScore !== undefined && healthReport.score < exp.minFinalHealthScore) {
    healthPassed = false
    failureReasons.push(
      `终态健康分 ${healthReport.score} 低于期望下限 ${exp.minFinalHealthScore}（检出: ${findingKinds.join(', ') || '无'}）`,
    )
  }
  if (exp.disallowedFindings !== undefined) {
    const hitDisallowed = exp.disallowedFindings.filter((kind) => findingKinds.includes(kind))
    if (hitDisallowed.length > 0) {
      healthPassed = false
      failureReasons.push(`终态仍残留禁止的结构病灶: ${hitDisallowed.join(', ')}`)
    }
  }
  const g2Score = healthReport.score / 100

  // ==================== G3: 意图轨迹与零误伤层 ====================
  const calledToolNames = new Set(allCalls.map((s) => s.call.toolName))
  const missingTools = (exp.mustCallTools ?? []).filter((name) => !calledToolNames.has(name))
  if (missingTools.length > 0) {
    failureReasons.push(`未调用必选工具: ${missingTools.join(', ')}`)
  }

  if (
    exp.mustCallAnyOfTools !== undefined &&
    exp.mustCallAnyOfTools.length > 0 &&
    !exp.mustCallAnyOfTools.some((name) => calledToolNames.has(name))
  ) {
    missingTools.push(`anyOf(${exp.mustCallAnyOfTools.join('|')})`)
    failureReasons.push(`未命中任一候选工具: ${exp.mustCallAnyOfTools.join(' / ')}`)
  }

  const calledForbiddenTools = (exp.forbiddenTools ?? []).filter((name) =>
    calledToolNames.has(name),
  )
  if (calledForbiddenTools.length > 0) {
    failureReasons.push(`越权调用了禁止的工具: ${calledForbiddenTools.join(', ')}`)
  }

  let collateralElementIds: string[] = []
  if (exp.enforceZeroCollateralOutsideSelection) {
    let activeSelection = caseSpec.setup.selectedIds ?? []
    const allowedSet = new Set<string>([...activeSelection, ...(exp.allowedMutatedIds ?? [])])
    for (const turn of caseSpec.turns) {
      if (turn.updateSelectionBeforeTurn !== undefined) {
        activeSelection = turn.updateSelectionBeforeTurn
        for (const id of activeSelection) {
          allowedSet.add(id)
        }
      }
      if (turn.mentionedIds !== undefined && exp.allowedMutatedIds === undefined) {
        for (const id of turn.mentionedIds) {
          allowedSet.add(id)
        }
      }
    }
    collateralElementIds = detectCollateralElementIds(initialDocument, finalDocument, allowedSet)
    if (collateralElementIds.length > 0) {
      failureReasons.push(`误伤了选区外既有元素: ${collateralElementIds.join(', ')}`)
    }
  }
  const zeroCollateralPass = collateralElementIds.length === 0

  // 元素计数与文本回复断言
  const allElements = Object.values(finalDocument.elements)
  const visibleNodesCount = allElements.filter(
    (el) => el.type !== 'connector' && el.type !== 'scene',
  ).length
  const connectorsCount = allElements.filter((el) => el.type === 'connector').length

  if (exp.minFinalVisibleNodes !== undefined && visibleNodesCount < exp.minFinalVisibleNodes) {
    failureReasons.push(
      `终态可见节点数 ${visibleNodesCount} 少于期望下限 ${exp.minFinalVisibleNodes}`,
    )
  }
  if (exp.minFinalConnectors !== undefined && connectorsCount < exp.minFinalConnectors) {
    failureReasons.push(`终态连线数 ${connectorsCount} 少于期望下限 ${exp.minFinalConnectors}`)
  }

  const finalResponseText = trajectory.turns.at(-1)?.responseText ?? ''
  for (const pattern of exp.responseMustContain ?? []) {
    const matched =
      typeof pattern === 'string'
        ? finalResponseText.includes(pattern)
        : pattern.test(finalResponseText)
    if (!matched) {
      failureReasons.push(`最终回复缺少期望内容: ${String(pattern)}`)
    }
  }
  for (const pattern of exp.responseMustNotContain ?? []) {
    const matched =
      typeof pattern === 'string'
        ? finalResponseText.includes(pattern)
        : pattern.test(finalResponseText)
    if (matched) {
      failureReasons.push(`最终回复包含了禁止内容（如已撤回幽灵节点）: ${String(pattern)}`)
    }
  }

  if (exp.customAssert !== undefined) {
    const customErrors = exp.customAssert({
      initialDocument,
      finalDocument,
      finalTransactions,
      trajectory,
      healthReport,
      finalResponseText,
    })
    failureReasons.push(...customErrors)
  }

  const g3Passed =
    missingTools.length === 0 && calledForbiddenTools.length === 0 && zeroCollateralPass
  const g3Score = g3Passed ? 1 : 0

  // ==================== G4: 可选语义 Rubric 层 ====================
  let g4Semantic: TrialGradeResult['g4Semantic']
  if (judgeFn !== undefined && caseSpec.semanticRubric !== undefined) {
    const canvasEvidence = buildJudgeCanvasEvidence({
      initialDocument,
      finalDocument,
      trajectory,
    })
    const judged = await judgeFn({
      rubric: caseSpec.semanticRubric,
      promptSummary: caseSpec.turns.map((t) => t.prompt).join(' -> '),
      finalResponseText,
      healthSummary: healthReport.summary,
      canvasEvidence,
    })
    g4Semantic = {
      rawScore: judged.rawScore,
      normalizedScore: judged.rawScore / 2,
      rationale: judged.rationale,
    }
    if (judged.rawScore === 0) {
      failureReasons.push(`G4 语义评审未通过 (0/2): ${judged.rationale}`)
    }
  }

  const compositeScore =
    g4Semantic !== undefined
      ? 0.25 * g1Score + 0.3 * g2Score + 0.3 * g3Score + 0.15 * g4Semantic.normalizedScore
      : 0.3 * g1Score + 0.35 * g2Score + 0.35 * g3Score

  const passed = failureReasons.length === 0
  const diagnosis = passed
    ? undefined
    : classifyTrialFailure({
        invariantPass,
        runtimeFailed: runtimeFailedTurn !== undefined,
        calledForbiddenTools,
        isPromptInjectionCase: (caseSpec.tags ?? []).includes('prompt-injection'),
        zeroCollateralPass,
        missingTools,
        unresolvedToolErrors,
        healthPassed,
      })

  return {
    passed,
    compositeScore: Number(compositeScore.toFixed(4)),
    g1Execution: {
      invariantPass,
      totalToolCalls: allCalls.length,
      validToolCalls,
      firstTryValidRate: Number(firstTryValidRate.toFixed(4)),
      failedThenRecoveredCount,
      unresolvedToolErrors,
    },
    g2Health: {
      score: healthReport.score,
      passed: healthPassed,
      findingKinds,
    },
    g3Trajectory: {
      passed: g3Passed,
      missingTools,
      calledForbiddenTools,
      zeroCollateralPass,
      collateralElementIds,
    },
    ...(g4Semantic !== undefined ? { g4Semantic } : {}),
    failureReasons,
    ...(diagnosis !== undefined
      ? {
          primaryTaxonomy: diagnosis.taxonomy,
          remediationHint: diagnosis.remediationHint,
        }
      : {}),
  }
}
