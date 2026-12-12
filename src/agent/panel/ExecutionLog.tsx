/**
 * 执行记录视图（M1 任务 4.2~4.3；issue #197 瞬态化升级）：按 episode 分组展示工具调用。
 *
 * 交互形态：
 * - 运行中：同一轮只渲染一行覆盖刷新的瞬态状态 `exec-live-status`（「正在调用 {toolName}…（第 k 步）」）；
 * - 完成后：每轮默认折叠为一行摘要 `exec-episode-summary`（「N 次工具调用 · 影响 M 个元素 · 撤回此轮」），
 *   点击或聚焦后按 Enter 展开/收起该轮全部 `RecordCard`；
 * - 含失败调用的轮次默认展开，错误码、自纠提示与出错位置直接可见；
 * - 已撤回的轮次在摘要上标注「已撤回」，折叠态下可直接点击「撤回此轮」无需展开；
 * - 展开后的卡片保留「受影响元素」可点击高亮 Chip、默认折叠的「查看结果」与「入参」明细。
 */

import { useState, type MouseEvent } from 'react'
import { affectedIdsForEpisode, attributionKindForEpisode } from '../../canvas/attributionHighlight'
import type { AttributionKind } from '../../canvas/attribution'
import type { AgentPanelDeps, ExecutionRecordEntry } from './types'
import { toolResultText } from './toolResultEcho'
import {
  deriveLiveExecutionStatus,
  findLatestLiveFailure,
  formatLiveExecutionStatus,
  summarizeEpisodeRecords,
  type LiveExecutionFailureSummary,
  type LiveExecutionStatus,
} from './sessionView'
import { AlertIcon, CheckIcon, ChevronIcon, LoaderIcon } from './icons'

export function LiveExecutionStatusRow({
  status,
  latestFailure = null,
  testId = 'exec-live-status',
  className,
  announceFailure = true,
}: {
  readonly status: LiveExecutionStatus
  readonly latestFailure?: LiveExecutionFailureSummary | null
  readonly testId?: string
  readonly className?: string
  /** 镜像行只是视觉同步：不承担 alert 语义与 exec-live-failure 唯一标识，避免重复播报与重复 testid */
  readonly announceFailure?: boolean
}) {
  return (
    <div
      className={className ? `exec-live-status ${className}` : 'exec-live-status'}
      data-testid={testId}
      data-step={status.step}
      data-tool={status.toolName}
      role="status"
      aria-live="polite"
    >
      <LoaderIcon size={12} className="exec-spinner" />
      <span className="exec-live-status-text">{formatLiveExecutionStatus(status)}</span>
      {latestFailure !== null && (
        <span
          className="exec-error exec-live-error"
          {...(announceFailure ? { role: 'alert', 'data-testid': 'exec-live-failure' } : {})}
        >
          <AlertIcon size={11} />
          <span>
            {latestFailure.code}:{latestFailure.message}
            {latestFailure.path !== undefined && `(${latestFailure.path})`}
          </span>
        </span>
      )}
    </div>
  )
}

export function EpisodeExecutionGroup({
  episode,
  episodeNumber,
  records,
  onHighlight,
  elementLabels,
  isReverted = false,
  onRevertEpisode,
  onTransientHighlight,
  onTransientFocus,
  onTransientBlur,
  inline = false,
}: {
  readonly episode: string
  readonly episodeNumber?: number
  readonly records: readonly ExecutionRecordEntry[]
  readonly onHighlight: AgentPanelDeps['onHighlight']
  readonly elementLabels?: Readonly<Record<string, string>>
  readonly isReverted?: boolean
  readonly onRevertEpisode?: (episode: string) => void
  /** 悬停 / 聚焦轮次摘要头时的瞬态归因高亮上报（离开时传空集合） */
  readonly onTransientHighlight?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  /** 键盘 focus / blur 的独立来源上报 */
  readonly onTransientFocus?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  readonly onTransientBlur?: () => void
  readonly inline?: boolean
}) {
  const summary = summarizeEpisodeRecords(records)
  const episodeHighlight = {
    ids: affectedIdsForEpisode(records, episode),
    origin: attributionKindForEpisode(records, episode),
  }
  // null 表示遵循默认策略（正常轮次折叠、含失败调用轮次默认展开），刷新恢复后自动回到默认态
  const [expandedOverride, setExpandedOverride] = useState<boolean | null>(null)
  const expanded = expandedOverride ?? summary.hasFailure
  const toggle = () => {
    setExpandedOverride(!expanded)
  }

  const handleSummaryClick = (event: MouseEvent<HTMLDivElement>) => {
    // 点击内层独立按钮（toggle 或「撤回此轮」）时由按钮自身处理，点击摘要行空白区时展开/收起
    if (event.target instanceof Element && event.target.closest('button') !== null) {
      return
    }
    toggle()
  }

  const canRevert = !isReverted && summary.hasMutation && onRevertEpisode !== undefined

  return (
    <article
      className={inline ? 'exec-group inline-exec' : 'exec-group'}
      data-episode={episode}
      data-has-failure={summary.hasFailure ? 'true' : 'false'}
    >
      <div
        className={`exec-episode-summary${expanded ? ' is-expanded' : ''}${summary.hasFailure ? ' has-failure' : ''}`}
        data-testid="exec-episode-summary"
        data-episode={episode}
        data-expanded={expanded ? 'true' : 'false'}
        onClick={handleSummaryClick}
      >
        <button
          type="button"
          className="exec-episode-summary-toggle"
          data-testid="exec-episode-header"
          aria-expanded={expanded}
          onClick={toggle}
          onMouseEnter={() => onTransientHighlight?.(episodeHighlight)}
          onMouseLeave={() => onTransientHighlight?.({ ids: [], origin: episodeHighlight.origin })}
          onFocus={() => onTransientFocus?.(episodeHighlight)}
          onBlur={(event) => {
            // 焦点在同一按钮内移动时不清除，避免闪烁
            if (event.currentTarget.contains(event.relatedTarget)) return
            onTransientBlur?.()
          }}
        >
          <ChevronIcon size={12} className={`exec-episode-chevron${expanded ? ' is-open' : ''}`} />
          {episodeNumber !== undefined && (
            <span className="exec-episode-index">指令 {episodeNumber}</span>
          )}
          <span className="exec-episode-summary-text">
            {summary.toolCount} 次工具调用 · 影响 {summary.affectedCount} 个元素
          </span>
          {summary.hasFailure && <span className="exec-episode-fail-badge">含失败</span>}
          {isReverted && <span className="exec-reverted-badge">已撤回</span>}
        </button>

        {canRevert && (
          <span className="exec-episode-summary-actions">
            <span className="exec-episode-summary-sep" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              className="exec-revert-btn exec-episode-revert-btn"
              onClick={() => onRevertEpisode(episode)}
            >
              撤回此轮
            </button>
          </span>
        )}
      </div>

      {expanded && (
        <div className="exec-episode-cards" data-testid="exec-episode-cards">
          {records.map((record) => (
            <RecordCard
              key={record.callId}
              record={record}
              onHighlight={onHighlight}
              elementLabels={elementLabels}
            />
          ))}
        </div>
      )}
    </article>
  )
}

const TOOL_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  web_search: '联网搜索',
  research_web: '资料检索',
  create_elements: '添加元素',
  update_elements: '修改元素',
  delete_elements: '删除元素',
  connect_elements: '连接元素',
  arrange_elements: '整理排版',
  get_canvas_state: '读取画布',
  search_elements: '查找元素',
  create_scene: '生成结构图',
  reflow_scene: '重排结构',
  generate_image: '生成图片',
  analyze_reference: '解析参考图',
  summarize_history: '整理对话摘要',
}

function formatToolDisplayName(toolName: string): string {
  return TOOL_DISPLAY_NAMES[toolName] ?? toolName
}

export function ExecutionLog({
  records,
  episodes,
  onHighlight,
  elementLabels,
  revertedEpisodes,
  onRevertEpisode,
  busy = false,
  activeTurnId,
  onTransientHighlight,
  onTransientFocus,
  onTransientBlur,
}: {
  /** 全部执行记录(时间序) */
  readonly records: readonly ExecutionRecordEntry[]
  /** episode 顺序表(分组标题顺序依据) */
  readonly episodes: readonly string[]
  readonly onHighlight: AgentPanelDeps['onHighlight']
  readonly elementLabels?: Readonly<Record<string, string>>
  readonly revertedEpisodes?: ReadonlySet<string>
  readonly onRevertEpisode?: (episode: string) => void
  readonly busy?: boolean
  readonly activeTurnId?: string
  /** 悬停 / 聚焦轮次分组头时的瞬态高亮上报(离开时传空集合) */
  readonly onTransientHighlight?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  /** 键盘 focus / blur 的独立来源上报 */
  readonly onTransientFocus?: (highlight: {
    readonly ids: readonly string[]
    readonly origin: AttributionKind
  }) => void
  readonly onTransientBlur?: () => void
}) {
  if (records.length === 0) return null

  const liveStatus = deriveLiveExecutionStatus(records, { busy, activeTurnId })

  // 同一条指令(episode)的多次工具执行归为一组(规格:执行记录与 episode 关联)
  const grouped = new Map<string, ExecutionRecordEntry[]>()
  for (const record of records) {
    const list = grouped.get(record.episode)
    if (list === undefined) grouped.set(record.episode, [record])
    else list.push(record)
  }
  // 分组顺序:优先按 episodes 表(episode-started 顺序),其后补未登记的 episode
  const groups: string[] = []
  for (const episode of episodes) if (grouped.has(episode)) groups.push(episode)
  for (const episode of grouped.keys()) if (!groups.includes(episode)) groups.push(episode)

  const liveEpisode = liveStatus?.episode

  return (
    <section className="execution-log" aria-label="执行记录">
      <div className="exec-header">
        <h3 className="exec-title">
          工具执行
          <span className="exec-count">{records.length} 次</span>
        </h3>
      </div>

      {groups.map((episode, index) => {
        const epRecords = grouped.get(episode) ?? []
        if (liveStatus !== null && episode === liveEpisode) {
          const liveFailure = findLatestLiveFailure(epRecords, { episode })
          return (
            <LiveExecutionStatusRow key={episode} status={liveStatus} latestFailure={liveFailure} />
          )
        }
        return (
          <EpisodeExecutionGroup
            key={episode}
            episode={episode}
            episodeNumber={index + 1}
            records={epRecords}
            onHighlight={onHighlight}
            elementLabels={elementLabels}
            isReverted={revertedEpisodes?.has(episode) ?? false}
            onRevertEpisode={onRevertEpisode}
            onTransientHighlight={onTransientHighlight}
            onTransientFocus={onTransientFocus}
            onTransientBlur={onTransientBlur}
          />
        )
      })}
    </section>
  )
}

export function RecordCard({
  record,
  onHighlight,
  elementLabels,
}: {
  readonly record: ExecutionRecordEntry
  readonly onHighlight: AgentPanelDeps['onHighlight']
  readonly elementLabels?: Readonly<Record<string, string>>
}) {
  const success = record.status === 'success' && record.result?.ok === true ? record.result : null
  const failure =
    record.status === 'failure' && record.result !== undefined && !record.result.ok
      ? record.result
      : null

  return (
    <div className="exec-card" data-call-id={record.callId}>
      <div className="exec-card-top">
        <span className="exec-tool" title={record.toolName}>
          {formatToolDisplayName(record.toolName)}
          {record.step !== undefined && <em className="exec-step">第 {record.step} 步</em>}
        </span>
        <span className={`exec-status ${record.status}`}>
          {record.status === 'running' ? (
            <>
              <LoaderIcon size={10} className="exec-spinner" />
              执行中
            </>
          ) : record.status === 'success' ? (
            <>
              <CheckIcon size={10} />
              成功
            </>
          ) : (
            <>
              <AlertIcon size={10} />
              失败
            </>
          )}
        </span>
        {record.durationMs !== undefined && (
          <span className="exec-duration">{record.durationMs} ms</span>
        )}
      </div>

      {success !== null && (success.affectedIds?.length ?? 0) > 0 && (
        <div className="exec-refs" aria-label="受影响元素">
          {(success.affectedIds ?? []).map((id) => (
            <button
              key={id}
              type="button"
              className="exec-ref"
              // 点击引用 → 定位高亮该元素(D13 瞬态,经组装层注入)
              onClick={() => onHighlight([id])}
              title={id}
            >
              {elementLabels?.[id] ?? id}
            </button>
          ))}
        </div>
      )}

      {failure !== null && (
        <p className="exec-error" role="alert">
          <AlertIcon size={11} />
          <span>
            {failure.code}:{failure.message}
            {failure.path !== undefined && `(${failure.path})`}
          </span>
        </p>
      )}

      {success !== null && (
        // 完整结果原文默认折叠:用原生 details / summary,折叠入口排在引用 chip 之后,
        // 不改变既有用例对「.inline-exec 内第一颗按钮是元素引用」的定位
        <details className="exec-result" data-testid="exec-result">
          <summary data-testid="exec-result-toggle">查看结果</summary>
          <div className="exec-summary" data-testid="exec-result-body">
            {toolResultText(record) ?? `影响 ${success.affectedIds?.length ?? 0} 个元素`}
          </div>
        </details>
      )}

      <details className="exec-params">
        <summary>入参</summary>
        <pre aria-label="入参摘要">{record.inputSummary}</pre>
      </details>
    </div>
  )
}
