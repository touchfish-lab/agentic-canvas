/**
 * 无头 AI 工作流评测 CLI 入口（evals/cli.ts）。
 *
 * 支持：
 * - npm run eval:mock                     // 确定性 Mock 35 题零成本基线门禁
 * - npm run eval:perturb                  // 抗饱和扰动扩题压测（105 题）
 * - EVAL_PROVIDER=openai-compatible npm run eval -- --trials 3 --judge
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { dirname, resolve } from 'node:path'
import { createAgenticServer } from '../src/server/index'
import { GOLDEN_EVAL_CASES, loadRegressionEvalCases } from './cases'
import type { SemanticJudgeFn } from './graders'
import { synthesizePerturbedSuite } from './perturb'
import {
  buildProviderFromOptions,
  renderEvalReportMarkdown,
  runEvalSuite,
  withRelativeApiFetchOrigin,
} from './runner'
import type { EvalCaseSpec, EvalSuiteReport } from './types'

type EvalProviderChoice = 'mock' | 'openai-compatible' | 'anthropic'

interface CliArgs {
  readonly provider: EvalProviderChoice
  readonly model?: string
  readonly trials?: number
  readonly category?: string
  readonly caseId?: string
  readonly perturb: boolean
  readonly includeRegressions: boolean
  readonly judge: boolean
  readonly proxyOrigin?: string
  readonly outPath: string
  readonly jsonPath: string
  readonly saveBaseline?: string
  readonly baseline?: string
}

function parseProvider(raw: string | undefined): EvalProviderChoice {
  if (raw === 'openai-compatible' || raw === 'anthropic' || raw === 'mock') {
    return raw
  }
  return 'mock'
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  const envProvider = parseProvider(
    process.env.EVAL_PROVIDER?.trim() || process.env.VITE_AGENT_PROVIDER?.trim(),
  )
  let provider: EvalProviderChoice = envProvider
  let model: string | undefined
  let trials: number | undefined
  let category: string | undefined
  let caseId: string | undefined
  let perturb = false
  let includeRegressions = false
  let judge = false
  let proxyOrigin: string | undefined
  let outPath = 'evals/reports/latest.md'
  let jsonPath = 'evals/reports/latest.json'
  let saveBaseline: string | undefined
  let baseline: string | undefined

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    const next = argv[i + 1]
    if (token === '--provider' && next !== undefined) {
      provider = parseProvider(next)
      i += 1
    } else if (token === '--model' && next !== undefined) {
      model = next
      i += 1
    } else if (token === '--trials' && next !== undefined) {
      const parsed = Number(next)
      if (Number.isInteger(parsed) && parsed >= 1) trials = parsed
      i += 1
    } else if (token === '--category' && next !== undefined) {
      category = next
      i += 1
    } else if (token === '--case' && next !== undefined) {
      caseId = next
      i += 1
    } else if (token === '--perturb') {
      perturb = true
    } else if (token === '--include-regressions') {
      includeRegressions = true
    } else if (token === '--judge') {
      judge = true
    } else if (token === '--proxy-origin' && next !== undefined) {
      proxyOrigin = next
      i += 1
    } else if (token === '--out' && next !== undefined) {
      outPath = next
      i += 1
    } else if (token === '--json' && next !== undefined) {
      jsonPath = next
      i += 1
    } else if (token === '--save-baseline' && next !== undefined) {
      saveBaseline = next
      i += 1
    } else if (token === '--baseline' && next !== undefined) {
      baseline = next
      i += 1
    }
  }

  return {
    provider,
    model,
    trials,
    category,
    caseId,
    perturb,
    includeRegressions,
    judge,
    proxyOrigin,
    outPath,
    jsonPath,
    saveBaseline,
    baseline,
  }
}

function resolveDefaultModel(provider: EvalProviderChoice): string {
  if (provider === 'mock') return 'smart-mock-planner'
  if (provider === 'openai-compatible') {
    return (
      process.env.OPENAI_MODEL?.trim() || process.env.VITE_AGENT_MODEL?.trim() || 'deepseek-chat'
    )
  }
  return (
    process.env.ANTHROPIC_MODEL?.trim() ||
    process.env.VITE_AGENT_MODEL?.trim() ||
    'claude-sonnet-4-20250514'
  )
}

function parseJudgeJson(rawText: string): {
  readonly rawScore: 0 | 1 | 2
  readonly rationale: string
} {
  const match = rawText.match(/\{[\s\S]*\}/)
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as { score?: unknown; rationale?: unknown }
      const score = parsed.score === 2 ? 2 : parsed.score === 1 ? 1 : 0
      const rationale =
        typeof parsed.rationale === 'string' ? parsed.rationale : rawText.slice(0, 120)
      return { rawScore: score, rationale }
    } catch {
      // 忽略解析异常并走降级打分
    }
  }
  return { rawScore: 1, rationale: `无法解析 JSON 打分响应：${rawText.slice(0, 80)}` }
}

function createSemanticJudge(
  provider: EvalProviderChoice,
  model: string,
  proxyOrigin: string | undefined,
): SemanticJudgeFn {
  if (provider === 'mock' || proxyOrigin === undefined) {
    return async ({ finalResponseText, healthSummary }) => {
      const hasSubstance = finalResponseText.trim().length >= 8
      return hasSubstance
        ? { rawScore: 2, rationale: `Mock 语义对齐通过（健康摘要: ${healthSummary}）` }
        : { rawScore: 0, rationale: '终态回复过短或为空，缺乏任务说明' }
    }
  }

  return async ({ rubric, promptSummary, finalResponseText, healthSummary, canvasEvidence }) => {
    const judgePrompt = [
      '你是 Agent 工作流质量评审员。请严格按 Rubric 对以下智能画布执行结果打分（0=未完成/违规，1=部分完成，2=完全符合）。',
      '注意：系统改动回执默认隐藏内部元素 ID 而展示中文名称，请结合下方画布元素 ID 对照表与实际画布变更事实综合判定，不要仅因回复未出现内部 ID 就判违规。',
      `任务序列：${promptSummary}`,
      `评分标准 (Rubric)：${rubric}`,
      `终态规则健康摘要：${healthSummary}`,
      ...(canvasEvidence !== undefined && canvasEvidence !== ''
        ? [`画布与工具事实证据：\n${canvasEvidence}`]
        : []),
      `Agent 最终回复：${finalResponseText}`,
      '只输出一行 JSON：{"score": 0 | 1 | 2, "rationale": "一句中文理由"}',
    ].join('\n')

    if (provider === 'openai-compatible') {
      const res = await fetch(`${proxyOrigin}/api/openai/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [{ role: 'user', content: judgePrompt }],
        }),
      })
      if (!res.ok) {
        return { rawScore: 1, rationale: `Judge 接口异常 HTTP ${res.status}` }
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const text = data.choices?.[0]?.message?.content ?? ''
      return parseJudgeJson(text)
    }

    const res = await fetch(`${proxyOrigin}/api/anthropic/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 256,
        messages: [{ role: 'user', content: judgePrompt }],
      }),
    })
    if (!res.ok) {
      return { rawScore: 1, rationale: `Judge 接口异常 HTTP ${res.status}` }
    }
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>
    }
    const text = data.content?.[0]?.text ?? ''
    return parseJudgeJson(text)
  }
}

function writeFileEnsuringDir(filePath: string, content: string): void {
  const abs = resolve(process.cwd(), filePath)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, content, 'utf8')
}

async function startEphemeralProxy(): Promise<{
  readonly origin: string
  readonly close: () => Promise<void>
}> {
  const { server, relay } = createAgenticServer(process.env, {
    ignoreStoredProviderConfig: true,
  })
  await new Promise<void>((resolveReady) => {
    server.listen(0, '127.0.0.1', () => resolveReady())
  })
  const addr = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      relay.closeAll()
      await new Promise<void>((resolveClosed) => {
        server.close(() => resolveClosed())
      })
    },
  }
}

async function main(): Promise<void> {
  const envFile = resolve(process.cwd(), '.env')
  if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envFile)
  }

  const args = parseCliArgs(process.argv.slice(2))
  const modelLabel = args.model ?? resolveDefaultModel(args.provider)
  const trialsPerCase = args.trials ?? (args.provider === 'mock' ? 1 : 3)

  let selectedCases: EvalCaseSpec[] = [...GOLDEN_EVAL_CASES]
  if (args.includeRegressions) {
    selectedCases.push(...loadRegressionEvalCases())
  }
  if (args.category !== undefined) {
    selectedCases = selectedCases.filter((item) => item.category.includes(args.category!))
  }
  if (args.caseId !== undefined) {
    selectedCases = selectedCases.filter((item) => item.id.includes(args.caseId!))
  }
  if (args.perturb) {
    selectedCases = [...selectedCases, ...synthesizePerturbedSuite(selectedCases)]
  }

  if (selectedCases.length === 0) {
    process.stderr.write('未匹配到任何评测用例，请检查 --category 或 --case 参数。\n')
    process.exitCode = 1
    return
  }

  const proxyHandle =
    args.provider !== 'mock' && args.proxyOrigin === undefined ? await startEphemeralProxy() : null
  const proxyOrigin = args.proxyOrigin ?? proxyHandle?.origin

  try {
    const runtimeProvider = buildProviderFromOptions({
      provider: args.provider,
      proxyBaseOrigin: proxyOrigin,
    })
    const judgeFn = args.judge
      ? createSemanticJudge(args.provider, modelLabel, proxyOrigin)
      : undefined

    const report = await withRelativeApiFetchOrigin(proxyOrigin, () =>
      runEvalSuite(selectedCases, {
        providerLabel: args.provider,
        modelLabel,
        runtimeProvider,
        runtimeConfig: {
          model: modelLabel,
        },
        trialsPerCase,
        judgeFn,
      }),
    )

    const markdown = renderEvalReportMarkdown(report)
    writeFileEnsuringDir(args.outPath, markdown)
    writeFileEnsuringDir(args.jsonPath, `${JSON.stringify(report, null, 2)}\n`)
    if (args.saveBaseline !== undefined) {
      writeFileEnsuringDir(args.saveBaseline, `${JSON.stringify(report, null, 2)}\n`)
    }

    const passedCount = report.cases.filter((c) => c.passPowK).length
    process.stdout.write(
      `[eval] ${report.providerLabel}/${report.modelLabel} · ${passedCount}/${report.totals.totalCases} 题通过 (Pass^${trialsPerCase}=${(report.totals.passPowKRate * 100).toFixed(1)}%, 零误伤=${(report.totals.zeroCollateralRate * 100).toFixed(1)}%, 平均健康分=${report.totals.avgHealthScore.toFixed(1)}, P95=${report.totals.p95DurationMs}ms)\n`,
    )
    process.stdout.write(`[eval] 报告已写入 ${args.outPath} 与 ${args.jsonPath}\n`)

    const failedCases = report.cases.filter((c) => !c.passPowK)
    for (const item of failedCases) {
      process.stderr.write(
        `  - [FAIL] ${item.caseId} (${item.taxonomies.join(',') || 'UNKNOWN'}): ${item.sampleFailureReasons.join(' | ')}\n`,
      )
    }

    if (args.baseline !== undefined) {
      const baseAbs = resolve(process.cwd(), args.baseline)
      const baseReport = JSON.parse(readFileSync(baseAbs, 'utf8')) as EvalSuiteReport
      const passDelta = report.totals.passPowKRate - baseReport.totals.passPowKRate
      const colDelta = report.totals.zeroCollateralRate - baseReport.totals.zeroCollateralRate
      process.stdout.write(
        `[eval] 基线对比(${args.baseline}): Pass^k Δ=${(passDelta * 100).toFixed(2)}%, 零误伤 Δ=${(colDelta * 100).toFixed(2)}%\n`,
      )
      if (passDelta < -0.02 || colDelta < 0) {
        process.stderr.write('[eval] 检测到相对基线退化，门禁失败！\n')
        process.exitCode = 1
      }
      return
    }

    if (args.provider === 'mock' && report.totals.passPowKRate < 1) {
      process.exitCode = 1
    }
  } finally {
    if (proxyHandle !== null) {
      await proxyHandle.close()
    }
  }
}

void main()
