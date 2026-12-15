export {
  ALL_CANVAS_RULE_CATEGORIES,
  inspectCanvasDocument,
  type CanvasInspectionCounts,
  type CanvasInspectionReport,
  type CanvasRuleCategory,
  type CanvasRuleFinding,
  type CanvasRuleSeverity,
  type InspectCanvasOptions,
} from './rule-engine'

export {
  analyzeCanvasHealth,
  type CanvasHealthIssue,
  type CanvasHealthIssueKind,
  type CanvasHealthReport,
} from './diagnostics'

export {
  resolveOverlaps,
  type OverlapResolution,
  type OverlapResolutionMove,
  type ResolveOverlapsOptions,
} from './quick-fix'
