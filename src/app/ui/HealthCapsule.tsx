/**
 * 右下角静默体检胶囊（issue #196）：
 *
 * 零问题、用户未空闲或被抑制（Agent 运行中 / 删除确认中 / 拖拽编辑中 / 空画布破冰卡 / 同签名已关闭）时不渲染任何 DOM；
 * 出现时显示「检出 N 处问题」与非零分类计数，支持悬停高亮问题节点、点击「交给 AI 修复」或关闭本签名。
 */

import { useEffect, useMemo, useRef } from 'react'
import type { CanvasHealthIssue, CanvasHealthIssueKind } from '../../tools/insights/diagnostics'

import { useHealthFixButtons } from './useHealthFixButtons'

export interface HealthCapsuleProps {
  readonly issues: readonly CanvasHealthIssue[]
  readonly visible: boolean
  readonly dismissedSignature: string | null
  readonly onHoverIssues: (elementIds: readonly string[]) => void
  readonly onFixIssues: (elementIds: readonly string[]) => void
  readonly onDismiss: (signature: string) => void
}

const KIND_LABELS: readonly { readonly kind: CanvasHealthIssueKind; readonly label: string }[] = [
  { kind: 'isolated-node', label: '孤立' },
  { kind: 'overlapping-nodes', label: '重叠' },
  { kind: 'duplicate-text', label: '重复' },
  { kind: 'hierarchy-disorder', label: '层级' },
  { kind: 'empty-shape', label: '空白' },
]

export function HealthCapsule({
  issues,
  visible,
  dismissedSignature,
  onHoverIssues,
  onFixIssues,
  onDismiss,
}: HealthCapsuleProps) {
  const { problemIds, signature, breakdownText, total } = useMemo(() => {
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

  return (
    <div
      className="health-capsule"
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
    >
      <span className="health-capsule-dot" aria-hidden="true" />
      <div className="health-capsule-text">
        <strong className="health-capsule-title">检出 {total} 处问题</strong>
        {breakdownText !== '' && <span className="health-capsule-breakdown">{breakdownText}</span>}
      </div>
      <button
        type="button"
        className="health-capsule-fix-btn"
        data-testid="health-capsule-fix"
        onClick={() => onFixIssues(problemIds)}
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
  )
}
