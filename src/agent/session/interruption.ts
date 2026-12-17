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
  const path = call.input.highlightPath
  const input = Array.isArray(path)
    ? {
        ...call.input,
        highlightPath: path.map((id) => (refs.has(id) ? { ref: refs.get(id) } : id)),
      }
    : call.input
  return JSON.stringify([call.toolName, input], (key, value: unknown) => {
    if (
      typeof value === 'string' &&
      refs.has(value) &&
      ['tempId', 'fromTempId', 'toTempId'].includes(key)
    )
      return { ref: refs.get(value) }
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value
  })
}

export function appliedTransactions(events: readonly AgentSessionEvent[], turnId: string) {
  const ids = new Set<string>()
  for (const event of events) {
    if (event.turnId !== turnId || event.kind !== 'tool-result' || !event.result.ok) continue
    const tx = event.result.transaction
    if (tx?.id && tx.origin === 'agent' && tx.operations?.length) ids.add(tx.id)
  }
  return ids.size
}

export function stopMessage(events: readonly AgentSessionEvent[], turnId: string, reason: string) {
  return reason + '，本轮已应用 ' + appliedTransactions(events, turnId) + ' 个事务。'
}

// 无依赖的创建和更新可按项复用；连线、场景、路径或带布局选项的批次保留原子性。
function items(call: ToolCall) {
  const key =
    call.toolName === 'create_elements'
      ? 'elements'
      : call.toolName === 'update_elements'
        ? 'updates'
        : undefined
  if (!key || Object.keys(call.input).some((k) => k !== key && k !== 'autoSize')) return
  const list = call.input[key]
  if (
    !Array.isArray(list) ||
    !list.length ||
    list.some((item) => !item || item.kind === 'connector' || item.anchorId)
  )
    return
  return {
    key,
    list,
    keys: list.map((item) => signature({ ...call, input: { ...call.input, [key]: [item] } })),
  }
}

type Reuse = ToolExecutionSuccess & { remaining?: ToolCall }

export function retryOutputs(events: readonly AgentSessionEvent[]) {
  let index = events.length - 1
  while (index >= 0) {
    const e = events[index]
    if (e?.kind === 'user' && !e.isSteer) break
    index--
  }
  const saved = events.slice(Math.max(0, index)).flatMap((event) => {
    if (event.kind !== 'tool-result' || !event.result.ok || !event.result.transaction?.id) return []
    const result = event.result
    const output = result.output as { remaining?: ToolCall } | undefined
    const committed = output?.remaining ?? event.call
    const batch = items(committed)
    return [{ key: signature(committed), result, batch, used: new Set<number>() }]
  })
  return (call: ToolCall): Reuse | undefined => {
    const exact = saved.find((row) => row.key === signature(call) && !row.used.size)
    const ids: string[] = []
    let remaining: ToolCall | undefined
    if (exact) {
      exact.used.add(-1)
      ids.push(...exact.result.affectedIds)
    } else {
      const batch = items(call)
      if (!batch) return
      const rest = batch.list.filter((_, i) => {
        for (const row of saved) {
          if (!row.batch || row.used.has(-1)) continue
          const pos = row.batch.keys.findIndex(
            (key, j) => key === batch.keys[i] && !row.used.has(j),
          )
          const id = row.result.affectedIds[pos]
          if (pos < 0 || !id) continue
          row.used.add(pos)
          ids.push(id)
          return false
        }
        return true
      })
      if (!ids.length) return
      if (rest.length) remaining = { ...call, input: { ...call.input, [batch.key]: rest } }
    }
    return {
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: ids,
      output: { replayedIds: ids, ...(remaining ? { remaining } : {}) },
      ...(remaining ? { remaining } : {}),
      summary: '此操作已在上次执行时提交，本次未重复写入。',
    }
  }
}
