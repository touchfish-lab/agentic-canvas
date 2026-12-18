/**
 * 工作台画布结构健康体检适配器（P1 组 4 主动发现画布问题并提出建议）。
 *
 * 直接复用单源规则引擎 inspectCanvasDocument，统一工作台顶栏体检弹层与
 * inspect_canvas 工具的规则判定口径、问题描述与修复提示词。
 */

import type { CanvasDocument } from '../../shared/element'
import {
  inspectCanvasDocument,
  type CanvasRuleCategory,
  type CanvasRuleFinding,
  type InspectCanvasOptions,
} from './rule-engine'

export type CanvasHealthIssueKind =
  'isolated-node' | 'overlapping-nodes' | 'hierarchy-disorder' | 'duplicate-text' | 'empty-shape'

export interface CanvasHealthIssue {
  readonly id: string
  readonly kind: CanvasHealthIssueKind
  readonly severity: 'warning' | 'info'
  readonly title: string
  readonly description: string
  readonly elementIds: readonly string[]
  readonly repairElementIds?: readonly string[]
  readonly overlapNodeIds?: readonly string[]
  readonly suggestedPrompt: string
}

export interface CanvasHealthReport {
  readonly issues: readonly CanvasHealthIssue[]
  readonly score: number
}

const ISSUE_METADATA_BY_RULE: Readonly<
  Record<CanvasRuleCategory, { readonly id: string; readonly kind: CanvasHealthIssueKind }>
> = {
  'isolated-node': { id: 'issue-isolated-nodes', kind: 'isolated-node' },
  'overlapping-elements': { id: 'issue-overlapping-nodes', kind: 'overlapping-nodes' },
  'hierarchy-disorder': { id: 'issue-hierarchy-disorder', kind: 'hierarchy-disorder' },
  'duplicate-content': { id: 'issue-duplicate-text', kind: 'duplicate-text' },
  'unnamed-shape': { id: 'issue-empty-shapes', kind: 'empty-shape' },
}

function toHealthIssue(finding: CanvasRuleFinding): CanvasHealthIssue {
  const metadata = ISSUE_METADATA_BY_RULE[finding.kind]
  return {
    id: metadata.id,
    kind: metadata.kind,
    severity: finding.severity,
    title: finding.title,
    description: finding.detail,
    elementIds: finding.elementIds,
    ...(finding.repairElementIds && { repairElementIds: finding.repairElementIds }),
    ...(finding.overlapNodeIds && { overlapNodeIds: finding.overlapNodeIds }),
    suggestedPrompt: finding.suggestion,
  }
}

/**
 * 工作台体检入口：复用单源规则引擎。
 * 调用方通过 options.draftElementIds 声明尚未定稿的元素，使刚手工新建的空白图形暂不参与判定；
 * 没有任何有效问题时固定返回 100 分，顶栏据此不显示角标。
 */
export function analyzeCanvasHealth(
  document: CanvasDocument,
  options: InspectCanvasOptions = {},
): CanvasHealthReport {
  const report = inspectCanvasDocument(document, options)
  const issues = report.findings.map(toHealthIssue)
  return {
    issues,
    score: issues.length === 0 ? 100 : Math.max(20, report.score),
  }
}
