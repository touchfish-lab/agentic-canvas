import type { ToolCall, ToolExecutionSuccess } from '../../shared/tool-protocol'
import { orderedFields } from '../toolInput'
import { isElementIdList } from './storage'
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
    return orderedFields(value)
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

type Reuse = {
  result: ToolExecutionSuccess
  remaining?: ToolCall
  commitItems?: () => void
}

function lastInstruction(events: readonly AgentSessionEvent[]) {
  let index = events.length - 1
  while (index >= 0) {
    const e = events[index]
    if (e?.kind === 'user' && !e.isSteer) break
    index--
  }
  return events.slice(Math.max(0, index))
}

// 只用每次尝试的初始选区。旧版本没有独立记录，回读该轮首份有效上下文。
export function retrySelection(events: readonly AgentSessionEvent[]) {
  const attempts = lastInstruction(events)
  const selections = new Map<string, readonly string[]>()
  for (const event of attempts) {
    if (event.kind === 'selection') selections.set(event.turnId, event.selectedIds)
    if (
      event.kind === 'context' &&
      !selections.has(event.turnId) &&
      isElementIdList(event.selectedIds)
    )
      selections.set(event.turnId, event.selectedIds)
  }
  const original = attempts[0]
  return {
    ids: [...new Set([...selections.values()].flat())],
    missing: original?.kind !== 'user' || !selections.has(original.turnId),
  }
}

export function retryOutputs(events: readonly AgentSessionEvent[]) {
  const saved = lastInstruction(events).flatMap((event) => {
    if (event.kind !== 'tool-result' || !event.result.ok || !event.result.transaction?.id) return []
    const result = event.result
    const output = result.output as { remaining?: ToolCall } | undefined
    const committed = output?.remaining ?? event.call
    const batch = items(committed)
    return [{ key: signature(committed), result, batch, used: new Set<number>() }]
  })
  return (call: ToolCall): Reuse | undefined => {
    const key = signature(call)
    const exact = saved.find((row) => row.key === key && !row.used.size)
    // 试算或实际执行失败后，模型会修正整批参数再发。成功前不消耗已提交的项。
    const matches = new Map<(typeof saved)[number], Set<number>>()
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
          const pending = matches.get(row) ?? new Set<number>()
          const pos = row.batch.keys.findIndex(
            (key, j) => key === batch.keys[i] && !row.used.has(j) && !pending.has(j),
          )
          const id = row.result.affectedIds[pos]
          if (pos < 0 || !id) continue
          pending.add(pos)
          matches.set(row, pending)
          ids.push(id)
          return false
        }
        return true
      })
      if (!ids.length) return
      if (rest.length) remaining = { ...call, input: { ...call.input, [batch.key]: rest } }
    }
    const result: ToolExecutionSuccess = {
      ok: true,
      toolName: call.toolName,
      callId: call.callId,
      affectedIds: ids,
      output: { replayedIds: ids },
      summary: '此操作已在上次执行时提交，本次未重复写入。',
    }
    if (exact) return { result }
    return {
      result,
      remaining,
      commitItems() {
        for (const [row, pending] of matches) {
          for (const index of pending) row.used.add(index)
        }
      },
    }
  }
}
