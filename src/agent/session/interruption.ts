import type { ToolCall, ToolExecutionSuccess } from '../../shared/tool-protocol'
import type { AgentSessionEvent } from './types'

// 工具参数来自 JSON。对象键顺序和调用编号可变，数组顺序必须保留。
function signature(call: ToolCall): string {
  // 模型可能重分配临时 ID，按声明位置归一化本批引用，保留节点正文和真实 ID。
  const refs = new Map<string, number>()
  if (call.toolName === 'create_elements' && Array.isArray(call.input.elements)) {
    for (const [index, node] of call.input.elements.entries()) {
      const id: unknown = node?.tempId
      if (typeof id === 'string' && id.startsWith('tmp-')) refs.set(id, index)
    }
  }
  return JSON.stringify([call.toolName, call.input], (key, value: unknown) => {
    if (
      typeof value === 'string' &&
      refs.has(value) &&
      ['tempId', 'fromTempId', 'toTempId'].includes(key)
    )
      return refs.get(value)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value
  })
}

export function stopMessage(events: readonly AgentSessionEvent[], turnId: string, reason: string) {
  const ids = new Set<string>()
  for (const event of events) {
    if (event.turnId !== turnId || event.kind !== 'tool-result' || !event.result.ok) continue
    const tx = event.result.transaction
    if (tx?.id) ids.add(tx.id)
  }
  return reason + '，本轮已应用 ' + ids.size + ' 个事务。'
}

// 仅从最近一条原始输入起算。已提交的调用只返回结果，不能将旧事务再次计入本轮。
export function retryOutputs(events: readonly AgentSessionEvent[]) {
  const completed = new Map<string, ToolExecutionSuccess>()
  for (const event of events) {
    if (event.kind === 'user' && !event.isSteer) completed.clear()
    if (event.kind === 'tool-result' && event.result.ok && event.result.transaction?.id) {
      completed.set(signature(event.call), event.result)
    }
  }
  return (call: ToolCall): ToolExecutionSuccess | undefined => {
    const old = completed.get(signature(call))
    if (!old) return
    return {
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: old.affectedIds,
      output: old.output,
      summary: '此操作已在上次执行时提交，本次未重复写入。',
    }
  }
}
