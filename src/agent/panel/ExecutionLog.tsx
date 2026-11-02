/**
 * 执行记录视图(M1 任务 4.2~4.3):按 episode 分组展示工具调用。
 *
 * 每条记录含工具名、入参摘要(JSON 截断)与执行结果:
 * - 成功:影响摘要(summary,缺省为影响元素数)与 affectedIds 引用 chip;
 * - 失败:结构化错误码、自纠提示与出错的入参位置(JSON Pointer);
 * - 引用 chip 可点击 → 触发注入的 onHighlight(由组装层接画布 highlight/focus 瞬态)。
 */

import type { AgentPanelDeps, ExecutionRecordEntry } from './types'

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
    <section aria-label="执行记录" style={{ borderTop: '1px solid #ddd', paddingTop: '0.5rem' }}>
      <h3 style={{ margin: '0 0 0.4rem', fontSize: '0.95rem' }}>工具执行({records.length} 次)</h3>
      {groups.map((episode, index) => (
        <article
          key={episode}
          data-episode={episode}
          style={{ borderBottom: '1px dashed #eee', padding: '0.4rem 0' }}
        >
          <header style={{ fontSize: '0.8rem', color: '#666' }}>指令 {index + 1}</header>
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
    <div data-call-id={record.callId} style={{ padding: '0.3rem 0' }}>
      <code style={{ fontSize: '0.85rem' }}>{record.toolName}</code>
      <pre
        aria-label="入参摘要"
        style={{ margin: '0.2rem 0', fontSize: '0.75rem', whiteSpace: 'pre-wrap' }}
      >
        {record.inputSummary}
      </pre>
      {record.status === 'running' && <p style={{ margin: 0, color: '#666' }}>执行中…</p>}
      {success !== null && (
        <p style={{ margin: '0.2rem 0' }}>
          {success.summary ?? `影响 ${success.affectedIds.length} 个元素`}
          {success.affectedIds.length > 0 && (
            <span aria-label="受影响元素" style={{ marginLeft: '0.5rem' }}>
              {success.affectedIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  // 点击引用 → 定位高亮该元素(D13 瞬态,经组装层注入)
                  onClick={() => onHighlight([id])}
                  style={{ margin: '0 0.2rem', fontSize: '0.75rem' }}
                >
                  {id}
                </button>
              ))}
            </span>
          )}
        </p>
      )}
      {failure !== null && (
        <p role="alert" style={{ margin: '0.2rem 0', color: '#b00020', fontSize: '0.8rem' }}>
          {failure.code}:{failure.message}
          {failure.path !== undefined && `(${failure.path})`}
        </p>
      )}
    </div>
  )
}
