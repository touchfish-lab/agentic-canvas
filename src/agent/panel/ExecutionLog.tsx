/**
 * 执行记录视图(M1 任务 4.2~4.3):按 episode 分组展示工具调用。
 *
 * 每条记录含工具名、入参摘要(JSON 截断)与执行结果:
 * - 成功:影响摘要(summary,缺省为影响元素数)与 affectedIds 引用 chip;
 * - 失败:结构化错误码、自纠提示与出错的入参位置(JSON Pointer);
 * - 引用 chip 可点击 → 触发注入的 onHighlight(由组装层接画布 highlight/focus 瞬态)。
 */

import type { AgentPanelDeps, ExecutionRecordEntry } from './types'
import { AlertIcon, CheckIcon, LoaderIcon } from './icons'

export function ExecutionLog({
  records,
  episodes,
  onHighlight,
}: {
  /** 全部执行记录(时间序) */
  records: readonly ExecutionRecordEntry[]
  /** episode 顺序表(分组标题顺序依据) */
  episodes: readonly string[]
  onHighlight: AgentPanelDeps['onHighlight']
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

      {groups.map((episode, index) => (
        <article key={episode} className="exec-group" data-episode={episode}>
          <header className="exec-group-header">指令 {index + 1}</header>
          {[...(grouped.get(episode) ?? [])].map((record) => (
            <RecordCard key={record.callId} record={record} onHighlight={onHighlight} />
          ))}
        </article>
      ))}
    </section>
  )
}

function RecordCard({
  record,
  onHighlight,
}: {
  record: ExecutionRecordEntry
  onHighlight: AgentPanelDeps['onHighlight']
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

      {success !== null && (
        <div className="exec-summary">
          <span>{success.summary ?? `影响 ${success.affectedIds?.length ?? 0} 个元素`}</span>
        </div>
      )}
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
              {id}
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

      <details className="exec-params">
        <summary>入参</summary>
        <pre aria-label="入参摘要">{record.inputSummary}</pre>
      </details>
    </div>
  )
}
