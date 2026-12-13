/**
 * W1 ~ W6 共 35 道工作流评测黄金基准题集聚合入口与 Repro Bundle 回归适配器。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { type CanvasReproBundle, parseCanvasReproBundle } from '../../src/canvas/export'
import { checkStructureInvariants } from '../../src/canvas/invariants'
import { createCanvasStore } from '../../src/canvas/store'
import { inspectCanvasDocument } from '../../src/tools/insights/rule-engine'
import type { EvalCaseSpec } from '../types'
import { W1_GENERATION_CASES } from './w1-generation'
import { W2_TARGETED_EDIT_CASES } from './w2-targeted-edit'
import { W3_MESSY_AUTOFIX_CASES } from './w3-messy-autofix'
import { W4_SCALE_MEMORY_CASES } from './w4-scale-memory'
import { W5_ERROR_RECOVERY_CASES } from './w5-error-recovery'
import { W6_COLLAB_AND_SAFETY_CASES } from './w6-collab-and-safety'

export {
  W1_GENERATION_CASES,
  W2_TARGETED_EDIT_CASES,
  W3_MESSY_AUTOFIX_CASES,
  W4_SCALE_MEMORY_CASES,
  W5_ERROR_RECOVERY_CASES,
  W6_COLLAB_AND_SAFETY_CASES,
}

export const GOLDEN_EVAL_CASES: readonly EvalCaseSpec[] = [
  ...W1_GENERATION_CASES,
  ...W2_TARGETED_EDIT_CASES,
  ...W3_MESSY_AUTOFIX_CASES,
  ...W4_SCALE_MEMORY_CASES,
  ...W5_ERROR_RECOVERY_CASES,
  ...W6_COLLAB_AND_SAFETY_CASES,
]

function extractUserPromptsFromSessionEvents(
  sessionEvents: readonly unknown[] | undefined,
): string[] {
  if (!Array.isArray(sessionEvents)) return []
  const prompts: string[] = []
  for (const rawEvent of sessionEvents) {
    if (typeof rawEvent !== 'object' || rawEvent === null) continue
    const event = rawEvent as { kind?: unknown; text?: unknown }
    if (
      (event.kind === 'user-message' || event.kind === 'user') &&
      typeof event.text === 'string' &&
      event.text.trim() !== ''
    ) {
      prompts.push(event.text.trim())
    }
  }
  return prompts
}

function verifyBundleInvariantsAndReplay(bundle: CanvasReproBundle): string[] {
  const errors: string[] = []
  try {
    checkStructureInvariants(bundle.document.elements)
  } catch (error) {
    errors.push(`快照初始结构不变量异常: ${error instanceof Error ? error.message : String(error)}`)
    return errors
  }

  const txns = bundle.transactions
  if (txns.length > 0 && txns[0]!.operations.every((op) => op.kind === 'create')) {
    try {
      const replayStore = createCanvasStore()
      for (const tx of txns) {
        replayStore.applyTransaction(tx)
      }
      checkStructureInvariants(replayStore.getDocument().elements)
    } catch (error) {
      errors.push(
        `快照历史事务重放破坏不变量: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return errors
}

/** 将单个 CanvasReproBundle 转换为无头 AI 回归评测用例 */
export function reproBundleToEvalCase(bundle: CanvasReproBundle, slug: string): EvalCaseSpec {
  const baselineScore = inspectCanvasDocument(bundle.document).score
  const userPrompts = extractUserPromptsFromSessionEvents(bundle.sessionEvents)

  if (userPrompts.length > 0) {
    return {
      id: `repro-${slug}`,
      category: 'W6-collab-and-safety',
      title: `故障复现包回归：${bundle.title}`,
      setup: {
        document: bundle.document,
        transactions: bundle.transactions,
        selectedIds: bundle.selectedIds,
      },
      turns: userPrompts.map((prompt) => ({ prompt })),
      expectations: {
        minFinalHealthScore: baselineScore,
        customAssert: ({ finalDocument }) => {
          const errors = verifyBundleInvariantsAndReplay(bundle)
          try {
            checkStructureInvariants(finalDocument.elements)
          } catch (error) {
            errors.push(
              `终态结构不变量异常: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
          return errors
        },
      },
      tags: ['repro-regression'],
    }
  }

  return {
    id: `repro-${slug}`,
    category: 'W6-collab-and-safety',
    title: `故障复现包冒烟基线：${bundle.title}`,
    setup: {
      document: bundle.document,
      transactions: bundle.transactions,
      selectedIds: bundle.selectedIds,
    },
    turns: [{ prompt: '请对当前画布执行结构体检诊断' }, { prompt: '总结一下当前谁改了什么' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'summarize_canvas_history'],
      forbiddenTools: [
        'delete_elements',
        'update_elements',
        'create_elements',
        'create_scene',
        'arrange_elements',
        'connect_elements',
      ],
      enforceZeroCollateralOutsideSelection: true,
      allowedMutatedIds: [],
      minFinalHealthScore: baselineScore,
      customAssert: () => verifyBundleInvariantsAndReplay(bundle),
    },
    tags: ['repro-smoke'],
  }
}

/** 读取人工体验导出并放入 regressions 目录的 .repro.json 快照，自动转为无头 AI 回归或冒烟评测题 */
export function loadRegressionEvalCases(
  dirPath: string = resolve(process.cwd(), 'e2e/fixtures/regressions'),
): EvalCaseSpec[] {
  if (!existsSync(dirPath)) return []
  const files = readdirSync(dirPath)
    .filter((name) => name.endsWith('.repro.json'))
    .sort()
  return files.map((file) => {
    const raw = readFileSync(join(dirPath, file), 'utf8')
    const bundle = parseCanvasReproBundle(raw)
    const slug = basename(file, '.repro.json')
    return reproBundleToEvalCase(bundle, slug)
  })
}
