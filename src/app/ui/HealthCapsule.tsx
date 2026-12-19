/**
 * 右下角静默体检胶囊（issue #196）与可展开诊断面板（issue #293）：
 *
 * 零问题、用户未空闲或被抑制（Agent 运行中 / 删除确认中 / 拖拽编辑中 / 空画布破冰卡 / 同签名已关闭）时不渲染任何 DOM；
 * 出现时显示「检出 N 处问题」与非零分类计数，支持悬停高亮问题节点、点击「交给 AI 修复」或关闭本签名。
 *
 * 点击「详情」展开诊断面板：按问题逐条列出标题、说明与涉及元素数，
 * - 悬停某条问题只聚光该问题涉及的元素，移出后恢复聚光全部问题元素；
 * - 「定位」把该问题的元素聚焦到视口，「AI 修复」只把该问题的元素交给 AI；
 * - 「重叠」可本地一键错开（由调用方提交为单条事务，可一步撤销），失败时就地给出原因；
 * - 「空白图形」可二次确认后清理（由调用方提交为单条删除事务，可一步撤销）。
 * 新增能力全部通过可选回调提供，未传入时面板只展示信息，不渲染对应按钮。
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CanvasHealthIssue, CanvasHealthIssueKind } from '../../tools/insights/diagnostics'
import { useHealthFixButtons } from './useHealthFixButtons'
import '../styles/health-panel.css'

/** 本地快速修复的结果：成功时由调用方负责全局提示，失败时面板内展示原因 */
export interface HealthQuickFixOutcome {
  readonly ok: boolean
  readonly message?: string
}

export interface HealthCapsuleProps {
  readonly issues: readonly CanvasHealthIssue[]
  readonly visible: boolean
  readonly dismissedSignature: string | null
  readonly onHoverIssues: (elementIds: readonly string[]) => void
  readonly onFixIssues: (elementIds: readonly string[], kind?: CanvasHealthIssueKind) => void
  readonly onDismiss: (signature: string) => void
  /** 画布健康度（0-100），用于诊断面板头部展示 */
  readonly score?: number
  /** 把某条问题涉及的元素聚焦到视口 */
  readonly onLocateIssue?: (elementIds: readonly string[]) => void
  /** 本地一键错开重叠元素 */
  readonly onResolveOverlaps?: (elementIds: readonly string[]) => HealthQuickFixOutcome
  /** 发起清理时按当前文档复核候选范围 */
  readonly reviewEmptyShapes?: (elementIds: readonly string[]) => readonly string[]
  /** 二次确认后清理空白图形 */
  readonly onClearEmptyShapes?: (elementIds: readonly string[]) => void
}

const KIND_LABELS: readonly { readonly kind: CanvasHealthIssueKind; readonly label: string }[] = [
  { kind: 'isolated-node', label: '孤立' },
  { kind: 'overlapping-nodes', label: '重叠' },
  { kind: 'duplicate-text', label: '重复' },
  { kind: 'hierarchy-disorder', label: '层级' },
  { kind: 'empty-shape', label: '空白' },
]

const KIND_LABEL_MAP: Readonly<Record<CanvasHealthIssueKind, string>> = Object.fromEntries(
  KIND_LABELS.map(({ kind, label }) => [kind, label]),
) as Record<CanvasHealthIssueKind, string>

function scoreTone(score: number): 'good' | 'fair' | 'poor' {
  if (score >= 80) return 'good'
  if (score >= 60) return 'fair'
  return 'poor'
}

export function HealthCapsule({
  issues,
  visible,
  dismissedSignature,
  onHoverIssues,
  onFixIssues,
  onDismiss,
  score,
  onLocateIssue,
  onResolveOverlaps,
  reviewEmptyShapes,
  onClearEmptyShapes,
}: HealthCapsuleProps) {
  const [expanded, setExpanded] = useState(false)
  const [pendingClear, setPendingClear] = useState<{
    readonly issueId: string
    readonly ids: ReadonlySet<string>
  } | null>(null)
  const [failure, setFailure] = useState<{
    readonly issueId: string
    readonly text: string
  } | null>(null)
  const panelId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)

  const { problemIds, repairIds, signature, breakdownText, total } = useMemo(() => {
    const idSet = new Set<string>()
    const counts = new Map<CanvasHealthIssueKind, number>()
    for (const issue of issues) {
      const count = issue.kind === 'empty-shape' ? issue.elementIds.length : 1
      counts.set(issue.kind, (counts.get(issue.kind) ?? 0) + count)
      for (const id of issue.elementIds) {
        idSet.add(id)
      }
    }
    const sortedIds = [...idSet].sort()
    const parts: string[] = []
    for (const { kind, label } of KIND_LABELS) {
      const count = counts.get(kind) ?? 0
      if (count > 0) parts.push(`${label} ${count}`)
    }
    return {
      problemIds: sortedIds,
      repairIds: [
        ...new Set(issues.flatMap((issue) => issue.repairElementIds ?? issue.elementIds)),
      ].sort(),
      signature: sortedIds.join(','),
      breakdownText: parts.join(' · '),
      total: [...counts.values()].reduce((sum, count) => sum + count, 0),
    }
  }, [issues])

  const fixButtons = useHealthFixButtons()

  // 胶囊被空闲状态/运行状态卸载时不会触发 mouseleave：卸载时主动清空高亮，
  // 避免画布上残留 amber 高亮与 data-focused（与归因透镜的瞬态高亮约定一致）
  const hoverHandlerRef = useRef(onHoverIssues)
  useEffect(() => {
    hoverHandlerRef.current = onHoverIssues
  })
  useEffect(() => () => hoverHandlerRef.current([]), [])

  if (
    issues.length === 0 ||
    !visible ||
    (dismissedSignature !== null && dismissedSignature === signature)
  ) {
    return null
  }

  const toggleExpanded = () => {
    if (expanded) {
      toggleRef.current?.focus({ preventScroll: true })
      onHoverIssues([])
    }
    setExpanded((prev) => !prev)
    setPendingClear(null)
    setFailure(null)
  }

  return (
    <div
      className={`health-capsule${expanded ? ' is-expanded' : ''}`}
      data-testid="health-capsule"
      data-issue-count={total}
      data-signature={signature}
      ref={fixButtons}
      role="status"
      aria-live="polite"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseEnter={() => onHoverIssues(problemIds)}
      onMouseLeave={() => onHoverIssues([])}
      onFocus={() => onHoverIssues(problemIds)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        onHoverIssues([])
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          event.stopPropagation()
          event.preventDefault()
          toggleExpanded()
        }
      }}
    >
      <div className="health-capsule-row">
        <span className="health-capsule-dot" aria-hidden="true" />
        <div className="health-capsule-text">
          <strong className="health-capsule-title">检出 {total} 处问题</strong>
          {breakdownText !== '' && (
            <span className="health-capsule-breakdown">{breakdownText}</span>
          )}
        </div>
        <button
          type="button"
          className="health-capsule-expand-btn"
          data-testid="health-capsule-expand"
          aria-expanded={expanded}
          ref={toggleRef}
          aria-controls={expanded ? panelId : undefined}
          onClick={toggleExpanded}
        >
          {expanded ? '收起' : '详情'}
        </button>
        <button
          type="button"
          className="health-capsule-fix-btn"
          data-testid="health-capsule-fix"
          onClick={() => onFixIssues(repairIds)}
        >
          交给 AI 修复
        </button>
        <button
          type="button"
          className="health-capsule-dismiss-btn"
          data-testid="health-capsule-dismiss"
          aria-label="暂不提示"
          title="暂不提示当前问题集合"
          onClick={() => {
            onHoverIssues([])
            onDismiss(signature)
          }}
        >
          ×
        </button>
      </div>

      {expanded && (
        <div className="health-panel" id={panelId} data-testid="health-panel">
          {score !== undefined && (
            <div className="health-panel-score" data-testid="health-panel-score">
              <span className={`health-panel-score-value tone-${scoreTone(score)}`}>{score}</span>
              <span className="health-panel-score-label">
                画布健康度 · 悬停条目可在画布上查看对应元素
              </span>
            </div>
          )}
          <ul className="health-panel-list">
            {issues.map((issue) => {
              const issueIds = [...issue.elementIds].sort()
              const overlapIds = issue.overlapNodeIds ?? issue.elementIds
              // 同一类问题的 ID 不变，协作中新出现的空白图形需要另行确认。
              const confirmedIds =
                pendingClear?.issueId === issue.id
                  ? issue.elementIds.filter((id) => pendingClear.ids.has(id))
                  : null
              const failureText = failure?.issueId === issue.id ? failure.text : null
              return (
                <li
                  key={issue.id}
                  className={`health-issue-card severity-${issue.severity}`}
                  data-testid="health-issue-card"
                  data-issue-kind={issue.kind}
                  onMouseEnter={() => onHoverIssues(issueIds)}
                  onMouseLeave={() => onHoverIssues(problemIds)}
                  onFocus={(event) => {
                    event.stopPropagation()
                    onHoverIssues(issueIds)
                  }}
                >
                  <div className="health-issue-head">
                    <span className={`health-issue-kind kind-${issue.kind}`}>
                      {KIND_LABEL_MAP[issue.kind]}
                    </span>
                    <strong className="health-issue-title">{issue.title}</strong>
                  </div>
                  <p className="health-issue-desc">{issue.description}</p>
                  <div className="health-issue-meta">涉及 {issue.elementIds.length} 项</div>
                  {failureText !== null && (
                    <p className="health-issue-failure" data-testid="health-issue-failure">
                      {failureText}
                    </p>
                  )}
                  {confirmedIds !== null ? (
                    <div className="health-issue-actions" data-testid="health-issue-clear-confirm">
                      <span className="health-issue-confirm-text">
                        {confirmedIds.length === 0
                          ? '空白图形已变化，本次未删除'
                          : `删除 ${confirmedIds.length} 个空白图形？可按撤销恢复`}
                      </span>
                      {confirmedIds.length > 0 && (
                        <button
                          type="button"
                          className="health-issue-btn is-danger"
                          data-testid="health-issue-clear-confirm-btn"
                          onClick={() => {
                            setPendingClear(null)
                            onClearEmptyShapes?.(confirmedIds)
                          }}
                        >
                          确认删除
                        </button>
                      )}
                      <button
                        type="button"
                        className="health-issue-btn"
                        data-testid="health-issue-clear-cancel-btn"
                        onClick={() => setPendingClear(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <div className="health-issue-actions">
                      {onLocateIssue !== undefined && (
                        <button
                          type="button"
                          className="health-issue-btn"
                          data-testid="health-issue-locate"
                          onClick={() => onLocateIssue(issueIds)}
                        >
                          定位
                        </button>
                      )}
                      {issue.kind === 'overlapping-nodes' &&
                        overlapIds.length > 0 &&
                        onResolveOverlaps !== undefined && (
                          <button
                            type="button"
                            className="health-issue-btn is-primary"
                            data-testid="health-issue-quickfix"
                            title="在附近为重叠元素找到互不遮挡的位置，可一步撤销"
                            onClick={() => {
                              const outcome = onResolveOverlaps(overlapIds)
                              setFailure(
                                outcome.ok
                                  ? null
                                  : { issueId: issue.id, text: outcome.message ?? '暂时无法错开' },
                              )
                            }}
                          >
                            一键错开
                          </button>
                        )}
                      {issue.kind === 'empty-shape' && onClearEmptyShapes !== undefined && (
                        <button
                          type="button"
                          className="health-issue-btn"
                          data-testid="health-issue-clear"
                          onClick={() => {
                            const ids = reviewEmptyShapes?.(issue.elementIds) ?? issue.elementIds
                            setPendingClear({ issueId: issue.id, ids: new Set(ids) })
                          }}
                        >
                          清理空白
                        </button>
                      )}
                      <button
                        type="button"
                        className="health-issue-btn"
                        data-testid="health-issue-ai"
                        onClick={() =>
                          onFixIssues(
                            issue.repairElementIds ? [...issue.repairElementIds].sort() : issueIds,
                            issue.kind,
                          )
                        }
                      >
                        AI 修复
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
