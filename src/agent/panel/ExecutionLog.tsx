/**
 * 执行记录视图(M1 任务 4.2~4.3):按 episode 分组展示工具调用。
 *
 * 每条记录含工具名、入参摘要(JSON 截断)与执行结果:
 * - 成功:卡片默认只显示工具名、状态、耗时与 affectedIds 引用 chip(支持传入可读名称映射),
 *   完整结果原文折叠在「查看结果」后(issue #163:同一段结果不再在 Agent 回复里重复出现,
 *   卡片仍是可追溯的那一处);
 * - 失败:结构化错误码、自纠提示与出错的入参位置(JSON Pointer),错误始终直接可见;
 * - 引用 chip 可点击 → 触发注入的 onHighlight(由组装层接画布 highlight/focus 瞬态);
 * - 支持显示「已撤回」状态与「撤回此轮」按钮。
 */

import { affectedIdsForEpisode, attributionKindForEpisode } from '../../canvas/attributionHighlight'
import type { AttributionKind } from '../../canvas/attribution'
import type { AgentPanelDeps, ExecutionRecordEntry } from './types'
import { toolResultText } from './toolResultEcho'
import { AlertIcon, CheckIcon, LoaderIcon } from './icons'

export function ExecutionLog({
  records,
  episodes,
  onHighlight,
  elementLabels,
  revertedEpisodes,
  onRevertEpisode,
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
        const isReverted = revertedEpisodes?.has(episode) ?? false
        const hasSuccessfulMutation = epRecords.some(
          (item) =>
            item.status === 'success' &&
            item.result?.ok === true &&
            item.result.transaction !== undefined,
        )
        const episodeHighlight = {
          ids: affectedIdsForEpisode(records, episode),
          origin: attributionKindForEpisode(records, episode),
        }
        return (
          <article key={episode} className="exec-group" data-episode={episode}>
            <header
              className="exec-group-header"
              tabIndex={0}
              data-testid="exec-episode-header"
              onMouseEnter={() => onTransientHighlight?.(episodeHighlight)}
              onMouseLeave={() =>
                onTransientHighlight?.({ ids: [], origin: episodeHighlight.origin })
              }
              onFocus={() => onTransientFocus?.(episodeHighlight)}
              onBlur={(event) => {
                // 焦点在同一分组内移动时不清除,避免闪烁
                if (event.currentTarget.contains(event.relatedTarget)) return
                onTransientBlur?.()
              }}
            >
              <span>指令 {index + 1}</span>
              <span className="exec-group-actions">
                {isReverted && <span className="exec-reverted-badge">已撤回</span>}
                {!isReverted && hasSuccessfulMutation && onRevertEpisode !== undefined && (
                  <button
                    type="button"
                    className="exec-revert-btn"
                    onClick={() => onRevertEpisode(episode)}
                  >
                    撤回此轮
                  </button>
                )}
              </span>
            </header>
            {epRecords.map((record) => (
              <RecordCard
                key={record.callId}
                record={record}
                onHighlight={onHighlight}
                elementLabels={elementLabels}
              />
            ))}
          </article>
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
        <span className="exec-tool">
          {record.toolName}
          {record.step !== undefined && <em className="exec-step">Step {record.step}</em>}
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
