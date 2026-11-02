/**
 * Agent 对话面板(M1 任务 4.1~4.3 骨架,规格 agent-panel)。
 *
 * 职责与边界:
 * - 输入框 + 消息流:一条用户消息即一条用户指令,发起一轮 converse;
 *   Agent 文本按 text-delta 追加渲染、text-done 定型;
 * - 工具执行循环:收到 tool-call 事件 → 调用注入的 executeTool →
 *   runtime.resume 回传结果 → 继续消费流直到 turn-done(执行是调用方职责);
 * - 执行记录与引用定位(ExecutionLog)、错误展示均在本组件内装配;
 * - 本组件只依赖 shared 接口与注入回调(AgentPanelDeps),对 Runtime 实现、
 *   画布 store 均无感知,替换实现时零改动(规格「Mock 模式装配」)。
 */

import { useCallback, useState } from 'react'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import { ExecutionLog } from './ExecutionLog'
import type { AgentPanelDeps, ChatEntry, ExecutionRecordEntry } from './types'

/** 入参摘要长度上限:超出截断展示(完整入参可见于执行历史/后续 devtools) */
const INPUT_SUMMARY_LIMIT = 120

/** 入参摘要:序列化后截断,失败兜底为空对象展示 */
function summarizeInput(input: Readonly<Record<string, unknown>>): string {
  const json = JSON.stringify(input) ?? '{}'
  return json.length > INPUT_SUMMARY_LIMIT ? `${json.slice(0, INPUT_SUMMARY_LIMIT)}…` : json
}

/** 视图条目 ID:组件实例外单调自增即可保证唯一(仅用作 React key) */
let viewSeq = 0
const nextViewId = (prefix: string): string => `view-${prefix}-${(viewSeq += 1)}`

export function AgentPanel({ deps }: { deps: AgentPanelDeps }) {
  const [entries, setEntries] = useState<readonly ChatEntry[]>([])
  const [records, setRecords] = useState<readonly ExecutionRecordEntry[]>([])
  /** episode 顺序表:episode-started 记录,执行记录按它分组展示(规格) */
  const [episodes, setEpisodes] = useState<readonly string[]>([])
  const [input, setInput] = useState('')
  /** 一轮指令进行中:禁用输入,避免并发 converse */
  const [busy, setBusy] = useState(false)

  /** 执行一次工具调用并回传:任何桥接异常都兜底为失败结果,保证 resume 必然发生、流不悬挂 */
  const executeToolCall = useCallback(
    async (call: ToolCall, episode: string): Promise<void> => {
      setRecords((prev) => [
        ...prev,
        {
          callId: call.callId,
          toolName: call.toolName,
          episode,
          inputSummary: summarizeInput(call.input),
          status: 'running',
        },
      ])

      let result: ToolExecutionResult
      try {
        result = await deps.executeTool(call, episode)
      } catch (err) {
        result = {
          ok: false,
          toolName: call.toolName,
          callId: call.callId,
          code: 'execution_failed',
          message: `工具桥接执行异常:${err instanceof Error ? err.message : String(err)}`,
        }
      }

      setRecords((prev) =>
        prev.map((record) =>
          record.callId === call.callId
            ? { ...record, status: result.ok ? 'success' : 'failure', result }
            : record,
        ),
      )
      deps.runtime.resume(call.callId, result)
    },
    [deps],
  )

  const handleSend = useCallback(async (): Promise<void> => {
    const text = input.trim()
    if (text === '' || busy) return
    setInput('')
    setEntries((prev) => [...prev, { kind: 'user', id: nextViewId('user'), text }])
    setBusy(true)

    // 当前流式文本的条目 ID:首条 delta 开流,text-done 定型后置空
    let streamId: string | null = null
    const finalizeStream = (): void => {
      if (streamId === null) return
      const id = streamId
      streamId = null
      setEntries((prev) =>
        prev.map((entry) =>
          entry.kind === 'agent-text' && entry.id === id ? { ...entry, done: true } : entry,
        ),
      )
    }

    try {
      for await (const event of deps.runtime.converse({ message: text })) {
        switch (event.kind) {
          case 'episode-started':
            // 记录当前 episode(去重),执行记录分组展示依据
            setEpisodes((prev) => (prev.includes(event.episode) ? prev : [...prev, event.episode]))
            break
          case 'text-delta':
            if (streamId === null) {
              streamId = nextViewId('agent')
              const id = streamId
              setEntries((prev) => [
                ...prev,
                { kind: 'agent-text', id, text: event.text, done: false },
              ])
            } else {
              const id = streamId
              setEntries((prev) =>
                prev.map((entry) =>
                  entry.kind === 'agent-text' && entry.id === id
                    ? { ...entry, text: entry.text + event.text }
                    : entry,
                ),
              )
            }
            break
          case 'text-done':
            finalizeStream()
            break
          case 'tool-call':
            // 工具调用回合非流式:先定型已有文本,再进入执行 → resume 循环
            finalizeStream()
            await executeToolCall(event.call, event.episode)
            break
          case 'error':
            // error 不终止流(实现可能先出错、后兜底),仅展示可读信息
            setEntries((prev) => [
              ...prev,
              {
                kind: 'error',
                id: nextViewId('error'),
                message: event.error.message,
                retryable: event.error.retryable,
              },
            ])
            break
          case 'turn-done':
            break // 终止事件:由 finally 恢复输入态
        }
      }
    } finally {
      finalizeStream() // 兜底:实现漏发 text-done 时也定型
      setBusy(false)
    }
  }, [input, busy, deps, executeToolCall])

  return (
    <div style={{ display: 'grid', gap: '0.75rem' }}>
      <ol
        aria-label="消息流"
        style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.4rem' }}
      >
        {entries.map((entry) => {
          if (entry.kind === 'user') {
            return (
              <li key={entry.id} style={{ textAlign: 'right' }}>
                <span style={{ fontWeight: 600 }}>用户:</span>
                <span>{entry.text}</span>
              </li>
            )
          }
          if (entry.kind === 'agent-text') {
            return (
              <li key={entry.id}>
                <span style={{ fontWeight: 600 }}>Agent:</span>
                <span>{entry.text}</span>
                {!entry.done && <span aria-hidden="true">▍</span>}
              </li>
            )
          }
          return (
            <li key={entry.id} role="alert" style={{ color: '#b00020' }}>
              <span style={{ fontWeight: 600 }}>Agent 出错:</span>
              <span>{entry.message}</span>
              {entry.retryable && <span>(可重试)</span>}
            </li>
          )
        })}
      </ol>

      <ExecutionLog records={records} episodes={episodes} onHighlight={deps.onHighlight} />

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleSend()
        }}
        style={{ display: 'flex', gap: '0.5rem' }}
      >
        <input
          aria-label="指令输入"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入指令,例如:帮我创建一个流程图"
          disabled={busy}
          style={{ flex: 1 }}
        />
        <button type="submit" disabled={busy || input.trim() === ''}>
          发送
        </button>
      </form>
    </div>
  )
}
