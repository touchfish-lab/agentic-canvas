/**
 * 人机协同统一操作日志时间轴组件。
 *
 * 统一展示本地用户操作、AI Agent 工具执行与远程协作者同步事务：
 * - 来源过滤(全部 / AI / 人工 / 远程) + 变更类型过滤 + 单元素生命史锁定过滤；
 * - 展开查看字段级前后值对比(含填充/描边/文字色块预览与已删除元素原名称)；
 * - 支持对任意尚未撤回的 AI 指令轮次发起一键定向撤回。
 */

import { useMemo, useState } from 'react'
import type { AuditLogEntry, AuditTrailSummary } from '../../canvas/auditTrail'
import type { AttributionKind } from '../../canvas/attribution'
import { UndoIcon } from './icons'

export type AuditSourceFilter = 'all' | AttributionKind

export interface AuditTimelineProps {
  readonly summary: AuditTrailSummary
  readonly filterElementId: string | null
  readonly filterElementTitle?: string
  readonly onClearElementFilter: () => void
  readonly onFocusElements: (ids: readonly string[]) => void
  readonly onRevertEpisode: (episode: string) => void
  /** 悬停 / 聚焦条目时的瞬态归因高亮上报 */
  readonly onTransientHighlight?: (entry: AuditLogEntry) => void
  readonly onTransientFocus?: (entry: AuditLogEntry) => void
  /** 鼠标离开只清 hover 槽，键盘 focus 槽由 onClearTransientFocus 单独清理 */
  readonly onClearTransientHover?: () => void
  readonly onClearTransientFocus?: () => void
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const ss = String(date.getSeconds()).padStart(2, '0')
  return `${hh}:${mm}:${ss}`
}

function kindBadgeText(entry: AuditLogEntry): string {
  if (entry.actorKind === 'agent') return 'AI'
  if (entry.actorKind === 'user') return '手动'
  return '协作者'
}

export function AuditTimeline({
  summary,
  filterElementId,
  filterElementTitle,
  onClearElementFilter,
  onFocusElements,
  onRevertEpisode,
  onTransientHighlight,
  onTransientFocus,
  onClearTransientHover,
  onClearTransientFocus,
}: AuditTimelineProps) {
  const [sourceFilter, setSourceFilter] = useState<AuditSourceFilter>('all')
  const [keyword, setKeyword] = useState('')
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())

  const filteredEntries = useMemo(() => {
    const query = keyword.trim().toLowerCase()
    return summary.entries.filter((entry) => {
      if (sourceFilter !== 'all' && entry.actorKind !== sourceFilter) return false
      if (filterElementId !== null && !entry.affectedIds.includes(filterElementId)) return false
      if (query !== '') {
        const haystack = [
          entry.summary,
          entry.actorDisplay,
          entry.promptText ?? '',
          entry.modelName ?? '',
          ...entry.operations.map((op) => op.elementTitle),
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [filterElementId, keyword, sourceFilter, summary.entries])

  // 同一 episode 包含多条事务时仅在首张可见卡片显示唯一撤回按钮
  const primaryRevertEntryIds = useMemo(() => {
    const firstByEpisode = new Map<string, string>()
    for (const entry of filteredEntries) {
      const eligible =
        entry.actorKind === 'agent' &&
        !entry.isRevertAction &&
        !entry.reverted &&
        !summary.revertedEpisodes.has(entry.episode)
      if (eligible && !firstByEpisode.has(entry.episode)) {
        firstByEpisode.set(entry.episode, entry.id)
      }
    }
    return new Set(firstByEpisode.values())
  }, [filteredEntries, summary.revertedEpisodes])

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="audit-timeline" data-testid="audit-timeline">
      <div className="audit-toolbar">
        <div className="audit-filter-pills" role="tablist" aria-label="筛选记录">
          <button
            type="button"
            className={`audit-filter-btn${sourceFilter === 'all' ? ' active' : ''}`}
            data-testid="audit-filter-all"
            onClick={() => setSourceFilter('all')}
          >
            全部 <span>{summary.counts.total}</span>
          </button>
          <button
            type="button"
            className={`audit-filter-btn kind-agent${sourceFilter === 'agent' ? ' active' : ''}`}
            data-testid="audit-filter-agent"
            onClick={() => setSourceFilter('agent')}
          >
            AI <span>{summary.counts.agent}</span>
          </button>
          <button
            type="button"
            className={`audit-filter-btn kind-user${sourceFilter === 'user' ? ' active' : ''}`}
            data-testid="audit-filter-user"
            onClick={() => setSourceFilter('user')}
          >
            手动 <span>{summary.counts.user}</span>
          </button>
          {summary.counts.remote > 0 && (
            <button
              type="button"
              className={`audit-filter-btn kind-remote${sourceFilter === 'remote' ? ' active' : ''}`}
              data-testid="audit-filter-remote"
              onClick={() => setSourceFilter('remote')}
            >
              协作者 <span>{summary.counts.remote}</span>
            </button>
          )}
        </div>

        <input
          type="search"
          className="audit-search-input"
          aria-label="搜索轨迹"
          placeholder="搜索改动记录、元素名称或指令…"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />

        {filterElementId !== null && (
          <div className="audit-element-lock" data-testid="audit-element-filter-banner">
            <span>
              仅看元素历史：<strong>{filterElementTitle ?? filterElementId}</strong>
            </span>
            <button type="button" onClick={onClearElementFilter}>
              显示全部
            </button>
          </div>
        )}
      </div>

      <div className="audit-list">
        {filteredEntries.length === 0 ? (
          <div className="audit-empty">
            {keyword.trim() || sourceFilter !== 'all' || filterElementId !== null ? (
              <>
                <strong>没有匹配的修改记录</strong>
                <p>请更换关键词或清除筛选条件。</p>
              </>
            ) : (
              <>
                <strong>暂无修改记录</strong>
                <p>你和 AI 在画布上的每一次修改都会记录在这里，方便随时回看或撤回。</p>
              </>
            )}
          </div>
        ) : (
          filteredEntries.map((entry) => {
            const expanded = expandedIds.has(entry.id)
            const canRevertEpisode = primaryRevertEntryIds.has(entry.id)

            return (
              <article
                key={entry.id}
                className={`audit-card kind-${entry.actorKind}${entry.reverted ? ' is-reverted' : ''}`}
                data-testid={`audit-entry-${entry.id}`}
                tabIndex={0}
                onMouseEnter={() => onTransientHighlight?.(entry)}
                onMouseLeave={() => onClearTransientHover?.()}
                onFocus={() => onTransientFocus?.(entry)}
                onBlur={(event) => {
                  // 焦点在同一张卡片内移动时不清除,避免闪烁
                  if (event.currentTarget.contains(event.relatedTarget)) return
                  onClearTransientFocus?.()
                }}
              >
                <div className="audit-card-head">
                  <span className={`audit-actor-badge kind-${entry.actorKind}`}>
                    {kindBadgeText(entry)}
                  </span>
                  <div className="audit-card-meta">
                    <div className="audit-card-title-row">
                      <strong className="audit-card-summary">{entry.summary}</strong>
                      {entry.reverted && <span className="audit-reverted-pill">已撤回</span>}
                    </div>
                    <div className="audit-card-sub">
                      <span>{entry.actorDisplay}</span>
                      {entry.modelName !== undefined && (
                        <>
                          <span>·</span>
                          <span className="audit-model-tag">{entry.modelName}</span>
                        </>
                      )}
                      <span>·</span>
                      <time>{formatTime(entry.timestamp)}</time>
                    </div>
                  </div>
                </div>

                {entry.promptText !== undefined && entry.promptText !== '' && (
                  <div className="audit-prompt-quote" title={entry.promptText}>
                    指令：{entry.promptText}
                  </div>
                )}

                {entry.affectedIds.length > 0 && (
                  <div className="audit-chips">
                    {entry.affectedIds.slice(0, 6).map((id) => (
                      <button
                        key={id}
                        type="button"
                        className="audit-element-chip"
                        title={`定位 ${entry.elementLabels[id] ?? id}`}
                        onClick={() => onFocusElements([id])}
                      >
                        {entry.elementLabels[id] ?? id}
                      </button>
                    ))}
                    {entry.affectedIds.length > 6 && (
                      <button
                        type="button"
                        className="audit-element-chip"
                        onClick={() => onFocusElements(entry.affectedIds)}
                      >
                        +{entry.affectedIds.length - 6} 项
                      </button>
                    )}
                  </div>
                )}

                <div className="audit-card-actions">
                  <button
                    type="button"
                    className="audit-action-btn"
                    onClick={() => toggleExpand(entry.id)}
                  >
                    {expanded ? '收起对比' : `变更详情 (${entry.operations.length})`}
                  </button>
                  {canRevertEpisode && (
                    <button
                      type="button"
                      className="audit-action-btn danger"
                      data-testid={`audit-revert-${entry.episode}`}
                      onClick={() => onRevertEpisode(entry.episode)}
                    >
                      <UndoIcon size={12} />
                      撤回此轮
                    </button>
                  )}
                </div>

                {expanded && (
                  <div className="audit-diff-list">
                    {entry.operations.map((op, opIdx) => (
                      <div key={`${op.elementId}-${opIdx}`} className="audit-diff-item">
                        <div className="audit-diff-item-head">
                          <span className={`audit-op-kind kind-${op.kind}`}>
                            {op.kind === 'create' ? '新增' : op.kind === 'update' ? '修改' : '删除'}
                          </span>
                          <strong>{op.elementTitle}</strong>
                        </div>
                        {op.fields.length > 0 && (
                          <dl className="audit-diff-fields">
                            {op.fields.map((field, fIdx) => (
                              <div key={`${field.field}-${fIdx}`} className="audit-diff-row">
                                <dt>{field.label}</dt>
                                <dd>
                                  <span className="audit-val-before">
                                    {field.isColor && field.before.startsWith('#') && (
                                      <i
                                        className="audit-swatch"
                                        style={{ background: field.before }}
                                      />
                                    )}
                                    {field.before}
                                  </span>
                                  <span className="audit-val-arrow">→</span>
                                  <span className="audit-val-after">
                                    {field.isColor && field.after.startsWith('#') && (
                                      <i
                                        className="audit-swatch"
                                        style={{ background: field.after }}
                                      />
                                    )}
                                    {field.after}
                                  </span>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>
    </div>
  )
}
