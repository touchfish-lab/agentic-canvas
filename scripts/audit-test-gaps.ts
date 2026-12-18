/**
 * 测试覆盖盲区与定向变异探针审计脚本（自迭代引擎 F2）：
 * 1. 聚合核心确定性内核目录的 V8 语句与分支覆盖率，定位覆盖薄弱模块；
 * 2. 支持 `--mutate` 对关键安全与收敛守卫执行定向变异探针（布尔翻转 / 边界比较符翻转），
 *    确保测试断言真正锁死核心行为（拒绝“假绿灯测试”）。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

interface MetricSummary {
  readonly total: number
  readonly covered: number
  readonly pct: number
}

interface FileCoverageEntry {
  readonly statements: MetricSummary
  readonly branches: MetricSummary
  readonly functions: MetricSummary
  readonly lines: MetricSummary
}

type CoverageSummaryJson = Record<string, FileCoverageEntry>

interface MutationProbe {
  readonly id: string
  readonly description: string
  readonly file: string
  readonly target: string
  readonly replacement: string
  readonly testFiles: readonly string[]
}

const CORE_MODULE_PREFIXES = [
  'src/shared/',
  'src/canvas/store.ts',
  'src/canvas/invariants.ts',
  'src/canvas/collab/lww.ts',
  'src/tools/validate.ts',
  'src/tools/registry.ts',
  'src/tools/insights/rule-engine.ts',
  'src/agent/context/pruner.ts',
  'src/agent/runtime/mock-planner.ts',
  'src/agent/harness/middleware.ts',
  'src/agent/skills/catalog.ts',
  'src/server/provider-config.ts',
] as const

const MUTATION_PROBES: readonly MutationProbe[] = [
  {
    id: 'M1-invariants-self-loop',
    description: '自环连线拦截守卫（fromId === toId）',
    file: 'src/canvas/invariants.ts',
    target: 'element.fromId === element.toId',
    replacement: 'false',
    testFiles: [
      'src/canvas/__tests__/invariants-style.test.ts',
      'src/canvas/__tests__/fuzz-invariants.test.ts',
    ],
  },
  {
    id: 'M2-lww-tombstone-order',
    description: '协同 LWW 删除墓碑与创建水位裁决',
    file: 'src/canvas/collab/lww.ts',
    target: 'compareTransactionOrder(entry.deleteMark, baseSnap.mark) >= 0',
    replacement: 'false',
    testFiles: [
      'src/canvas/__tests__/collab.test.ts',
      'src/canvas/__tests__/fuzz-collab-lww.test.ts',
    ],
  },
  {
    id: 'M3-planner-isolated-full-canvas',
    description: '体检孤立节点修复忽略子集选区开关（preferSelection = false）',
    file: 'src/agent/runtime/mock-planner.ts',
    target: 'computeMissingConnections(deps.getSnapshot(), false)',
    replacement: 'computeMissingConnections(deps.getSnapshot(), true)',
    testFiles: ['src/agent/runtime/__tests__/mock-planner.test.ts'],
  },
  {
    id: 'M4-validate-finite-number',
    description: '工具 Schema 校验拦截 NaN/Infinity 非有限数值',
    file: 'src/tools/validate.ts',
    target: '!Number.isFinite(value)',
    replacement: 'false',
    testFiles: ['src/tools/__tests__/validate.test.ts'],
  },
  {
    id: 'M5-rule-engine-scene-isolation',
    description: '体检规则引擎隔离受控 scene 子元素误报',
    file: 'src/tools/insights/rule-engine.ts',
    target: 'element.sceneId === undefined',
    replacement: 'true',
    testFiles: ['src/tools/__tests__/rule-engine.test.ts'],
  },
  {
    id: 'M6-provider-loopback-guard',
    description: '供应商配置中心本机回环写权限守卫（防远端篡改密钥）',
    file: 'src/server/provider-config.ts',
    target: 'if (!isLoopbackAddress(context?.remoteAddress)) return false',
    replacement: 'if (false && !isLoopbackAddress(context?.remoteAddress)) return false',
    testFiles: ['src/server/__tests__/provider-config.test.ts'],
  },
  {
    id: 'M7-destructive-delete-threshold',
    description: '批量删除 >= 3 元素自动保护确认阈值守卫',
    file: 'src/agent/harness/middleware.ts',
    target: 'return effectiveCount >= DESTRUCTIVE_DELETE_THRESHOLD',
    replacement: 'return false',
    testFiles: [
      'src/agent/harness/__tests__/middleware-steering-guards.test.ts',
      'src/agent/panel/__tests__/steering-and-delete-guard.test.tsx',
    ],
  },
  {
    id: 'M8-harness-loop-circuit-breaker',
    description: 'AgentHarness 连续相同工具错误死循环熔断器',
    file: 'src/agent/harness/harness.ts',
    target: 'if (count < limit || result.ok) return null',
    replacement: 'return null',
    testFiles: ['src/agent/harness/__tests__/middleware-steering-guards.test.ts'],
  },
  {
    id: 'M9-converse-approval-loop',
    description: '对话入口向审批收尾传递同一步的熔断原因',
    file: 'src/agent/harness/harness.ts',
    target: 'const reasonMsg = loopGuard(effectiveCall, result, decision)',
    replacement: 'const reasonMsg = null',
    testFiles: ['src/agent/panel/__tests__/useAgentHarness.test.tsx'],
  },
]

function ensureCoverageSummary(forceRefresh: boolean): CoverageSummaryJson {
  const summaryPath = resolve(process.cwd(), 'coverage/coverage-summary.json')
  if (forceRefresh || !existsSync(summaryPath)) {
    console.log('正在采集 Vitest V8 覆盖率摘要...')
    execFileSync('npx', ['vitest', 'run', '--coverage.enabled=true'], {
      stdio: 'inherit',
      cwd: process.cwd(),
    })
  }
  return JSON.parse(readFileSync(summaryPath, 'utf8')) as CoverageSummaryJson
}

function printCoverageAudit(summary: CoverageSummaryJson): void {
  const rootPrefix = `${process.cwd().replace(/\\/g, '/')}/`
  const rows: Array<{
    readonly relPath: string
    readonly stmts: MetricSummary
    readonly branches: MetricSummary
  }> = []

  for (const [absPath, metrics] of Object.entries(summary)) {
    if (absPath === 'total') continue
    const normalized = absPath.replace(/\\/g, '/')
    const relPath = normalized.startsWith(rootPrefix)
      ? normalized.slice(rootPrefix.length)
      : normalized
    if (CORE_MODULE_PREFIXES.some((prefix) => relPath.startsWith(prefix))) {
      rows.push({
        relPath,
        stmts: metrics.statements,
        branches: metrics.branches,
      })
    }
  }

  rows.sort((a, b) => a.branches.pct - b.branches.pct)

  console.log('\n=== 核心内核模块覆盖率与盲区扫描报告 ===')
  console.log('| 模块路径 | 语句覆盖率 | 分支覆盖率 | 未覆盖分支数 |')
  console.log('| --- | --- | --- | --- |')
  for (const row of rows) {
    const uncoveredBranches = row.branches.total - row.branches.covered
    console.log(
      `| ${row.relPath} | ${row.stmts.pct.toFixed(1)}% (${row.stmts.covered}/${row.stmts.total}) | ${row.branches.pct.toFixed(1)}% (${row.branches.covered}/${row.branches.total}) | ${uncoveredBranches} |`,
    )
  }

  const total = summary.total
  if (total !== undefined) {
    console.log(
      `\n全仓总计：语句 ${total.statements.pct.toFixed(1)}% · 分支 ${total.branches.pct.toFixed(1)}% · 函数 ${total.functions.pct.toFixed(1)}%`,
    )
  }
}

function runMutationProbes(): void {
  console.log('\n=== 核心守卫定向变异探针检测 ===')
  let killed = 0
  const survived: MutationProbe[] = []

  for (const probe of MUTATION_PROBES) {
    const absFile = resolve(process.cwd(), probe.file)
    const original = readFileSync(absFile, 'utf8')
    if (!original.includes(probe.target)) {
      throw new Error(`变异探针 [${probe.id}] 未找到目标代码片段: ${probe.file} -> ${probe.target}`)
    }
    const mutated = original.replace(probe.target, probe.replacement)
    try {
      writeFileSync(absFile, mutated, 'utf8')
      try {
        execFileSync('npx', ['vitest', 'run', ...probe.testFiles], {
          stdio: 'pipe',
          cwd: process.cwd(),
          env: { ...process.env, FUZZ_SKIP_SEED_WRITE: '1' },
        })
        console.log(`  [SURVIVED] ${probe.id}: ${probe.description}`)
        survived.push(probe)
      } catch {
        killed += 1
        console.log(`  [KILLED]   ${probe.id}: ${probe.description}`)
      }
    } finally {
      writeFileSync(absFile, original, 'utf8')
    }
  }

  console.log(`\n变异击杀统计：${killed}/${MUTATION_PROBES.length} 已击杀`)
  if (survived.length > 0) {
    throw new Error(
      `发现 ${survived.length} 个存活变异（测试断言存在漏检）：${survived.map((s) => s.id).join(', ')}`,
    )
  }
}

function main(): void {
  const args = new Set(process.argv.slice(2))
  const refresh = args.has('--refresh')
  const mutate = args.has('--mutate')
  const mutateOnly = args.has('--mutate-only')

  if (!mutateOnly) {
    const summary = ensureCoverageSummary(refresh)
    printCoverageAudit(summary)
  }
  if (mutate || mutateOnly) {
    runMutationProbes()
  }
}

main()
