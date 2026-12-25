import type { CanvasDocument } from '../../shared/element'
import type { CanvasOperation } from '../../shared/transaction'
import type { ToolCall, ToolExecutionSuccess } from '../../shared/tool-protocol'
import { orderedFields } from '../toolInput'
import { isElementIdList } from './storage'
import type { AgentSessionEvent } from './types'

export interface RetryOutputsOptions {
  /** 当前画布文档快照：传入后仅复用仍在画布上生效的操作，绝不复用已撤销或被删除的元素 */
  readonly document?: CanvasDocument
  /** 已被用户撤销的 episode 集合：属于这些 episode 的历史提交绝不复用 */
  readonly revertedEpisodes?: ReadonlySet<string>
  /** 命中历史 create_elements 回放时回调，用于把新批次中的 tempId 绑定到已有真实元素 ID */
  readonly onReplayedTempId?: (tempId: string, realId: string) => void
}

export interface RetryReuse {
  readonly result: ToolExecutionSuccess
  readonly remaining?: ToolCall
  readonly replayedIds: readonly string[]
  readonly commitItems?: () => void
}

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

interface ParsedBatch {
  readonly key: 'elements' | 'updates' | 'elementIds'
  readonly list: readonly unknown[]
  readonly keys: readonly string[]
}

// 无依赖的创建、更新和删除可按项复用；连线、场景、路径或带布局选项的批次保留原子性。
function items(call: ToolCall): ParsedBatch | undefined {
  if (call.toolName === 'delete_elements') {
    if (Object.keys(call.input).some((k) => k !== 'elementIds')) return
    const list = call.input.elementIds
    if (!Array.isArray(list) || !list.length) return
    if (list.some((id) => typeof id !== 'string' || id.trim() === '')) return
    return {
      key: 'elementIds',
      list,
      keys: list.map((id) => JSON.stringify(['delete_elements', id])),
    }
  }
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

function lastInstruction(events: readonly AgentSessionEvent[]) {
  let index = events.length - 1
  while (index >= 0) {
    const e = events[index]
    if (e?.kind === 'user' && !e.isSteer) break
    index--
  }
  return events.slice(Math.max(0, index))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function patchStillApplied(actual: unknown, patch: unknown): boolean {
  if (patch === undefined) return true
  if (isPlainRecord(patch)) {
    if (!isPlainRecord(actual)) return false
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue
      if (!patchStillApplied(actual[k], v)) return false
    }
    return true
  }
  if (Array.isArray(patch)) {
    if (!Array.isArray(actual) || actual.length !== patch.length) return false
    return patch.every((item, idx) => patchStillApplied(actual[idx], item))
  }
  return Object.is(actual, patch)
}

function operationStillValidOnDocument(op: CanvasOperation, document: CanvasDocument): boolean {
  if (op.kind === 'create') {
    const id = op.element.id
    return typeof id === 'string' && document.elements[id] !== undefined
  }
  if (op.kind === 'delete') {
    return document.elements[op.elementId] === undefined
  }
  if (op.kind === 'update') {
    const current = document.elements[op.elementId]
    if (current === undefined) return false
    return patchStillApplied(current, op.patch)
  }
  return false
}

function transactionStillValidOnDocument(
  toolName: string,
  result: ToolExecutionSuccess,
  document: CanvasDocument,
): boolean {
  const ops = result.transaction?.operations ?? []
  if (ops.length > 0) {
    return ops.every((op) => operationStillValidOnDocument(op, document))
  }
  if (toolName === 'delete_elements') {
    return result.affectedIds.every((id) => document.elements[id] === undefined)
  }
  return result.affectedIds.every((id) => document.elements[id] !== undefined)
}

function resolveCreatedIds(result: ToolExecutionSuccess): string[] {
  const ops = result.transaction?.operations ?? []
  const createdFromOps = ops
    .filter(
      (op): op is Extract<CanvasOperation, { readonly kind: 'create' }> => op.kind === 'create',
    )
    .map((op) => op.element.id)
    .filter((id): id is string => typeof id === 'string' && id !== '')
  if (createdFromOps.length === 0) return [...result.affectedIds]
  // create_elements 对 operations 按「非连线在前、连线在后」排序，affectedIds 保留原始入参顺序；
  // 优先按 affectedIds 顺序筛选已创建的 ID，保证 tempId 绑定与输入 elements 下标一一对应。
  const createdSet = new Set(createdFromOps)
  const ordered = result.affectedIds.filter((id) => createdSet.has(id))
  if (ordered.length === createdSet.size) return ordered
  const seen = new Set(ordered)
  for (const id of createdFromOps) {
    if (!seen.has(id)) ordered.push(id)
  }
  return ordered
}

function resolveBatchItemTarget(
  toolName: string,
  committed: ToolCall,
  result: ToolExecutionSuccess,
  pos: number,
): { readonly id: string; readonly op?: CanvasOperation } | undefined {
  const ops = result.transaction?.operations ?? []
  if (toolName === 'create_elements') {
    const createOps = ops.filter(
      (op): op is Extract<CanvasOperation, { readonly kind: 'create' }> => op.kind === 'create',
    )
    const orderedIds = resolveCreatedIds(result)
    const id = orderedIds[pos] ?? result.affectedIds[pos]
    if (!id) return undefined
    const op = createOps.find((candidate) => candidate.element.id === id)
    return { id, ...(op ? { op } : {}) }
  }
  if (toolName === 'update_elements') {
    const updates = Array.isArray(committed.input.updates) ? committed.input.updates : []
    const item = updates[pos]
    const elementId =
      isPlainRecord(item) && typeof item.elementId === 'string' && item.elementId !== ''
        ? item.elementId
        : result.affectedIds[pos]
    if (!elementId) return undefined
    const op = ops.find(
      (candidate): candidate is Extract<CanvasOperation, { readonly kind: 'update' }> =>
        candidate.kind === 'update' && candidate.elementId === elementId,
    )
    return { id: elementId, ...(op ? { op } : {}) }
  }
  if (toolName === 'delete_elements') {
    const elementIds = Array.isArray(committed.input.elementIds) ? committed.input.elementIds : []
    const elementId =
      typeof elementIds[pos] === 'string' && elementIds[pos] !== ''
        ? elementIds[pos]
        : result.affectedIds[pos]
    if (!elementId) return undefined
    const op = ops.find(
      (candidate): candidate is Extract<CanvasOperation, { readonly kind: 'delete' }> =>
        candidate.kind === 'delete' && candidate.elementId === elementId,
    )
    if (ops.length > 0 && op === undefined && !result.affectedIds.includes(elementId)) {
      return undefined
    }
    return { id: elementId, ...(op ? { op } : {}) }
  }
  return undefined
}

function itemStillValidOnDocument(
  toolName: string,
  target: { readonly id: string; readonly op?: CanvasOperation },
  document: CanvasDocument,
): boolean {
  if (target.op !== undefined) {
    return operationStillValidOnDocument(target.op, document)
  }
  if (toolName === 'delete_elements') {
    return document.elements[target.id] === undefined
  }
  return document.elements[target.id] !== undefined
}

function collectCreateTempIdBindings(
  call: ToolCall,
  createdIds: readonly string[],
): Array<readonly [string, string]> {
  if (call.toolName !== 'create_elements' || !Array.isArray(call.input.elements)) return []
  const bindings: Array<readonly [string, string]> = []
  for (let index = 0; index < call.input.elements.length; index += 1) {
    const node = call.input.elements[index]
    const realId = createdIds[index]
    if (
      isPlainRecord(node) &&
      typeof node.tempId === 'string' &&
      node.tempId.trim() !== '' &&
      realId
    ) {
      bindings.push([node.tempId, realId])
    }
  }
  return bindings
}

const CREATE_TOOL_NAMES = new Set([
  'create_elements',
  'create_scene',
  'connect_elements',
  'generate_image',
  'environment_image',
])

/** 收集当前指令历次尝试中已创建的草稿元素 ID（排除已撤销和已被删除的 ID），供重试恢复可写草稿范围。 */
export function collectInstructionCreatedIds(
  events: readonly AgentSessionEvent[],
  options: {
    readonly document?: CanvasDocument
    readonly revertedEpisodes?: ReadonlySet<string>
  } = {},
): string[] {
  const attempts = lastInstruction(events)
  const revertedTxIds = new Set<string>()
  for (const event of attempts) {
    if (event.kind !== 'tool-result' || !event.result.ok) continue
    for (const id of event.result.transaction?.reverts ?? []) {
      revertedTxIds.add(id)
    }
  }
  const created = new Set<string>()
  for (const event of attempts) {
    if (event.kind !== 'tool-result' || !event.result.ok) continue
    const tx = event.result.transaction
    if (tx?.id && revertedTxIds.has(tx.id)) continue
    if (tx?.episode && options.revertedEpisodes?.has(tx.episode)) continue
    const ops = tx?.operations ?? []
    if (ops.length > 0) {
      for (const op of ops) {
        if (op.kind === 'create' && typeof op.element.id === 'string' && op.element.id !== '') {
          created.add(op.element.id)
        } else if (op.kind === 'delete') {
          created.delete(op.elementId)
        }
      }
    } else if (CREATE_TOOL_NAMES.has(event.call.toolName)) {
      for (const id of event.result.affectedIds) {
        created.add(id)
      }
    }
  }
  if (options.document !== undefined) {
    for (const id of [...created]) {
      if (options.document.elements[id] === undefined) {
        created.delete(id)
      }
    }
  }
  return [...created]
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

export function retryOutputs(
  events: readonly AgentSessionEvent[],
  options: RetryOutputsOptions = {},
): (call: ToolCall) => RetryReuse | undefined {
  const attempts = lastInstruction(events)
  const revertedTxIds = new Set<string>()
  for (const event of attempts) {
    if (event.kind !== 'tool-result' || !event.result.ok) continue
    for (const id of event.result.transaction?.reverts ?? []) {
      revertedTxIds.add(id)
    }
  }

  const saved = attempts.flatMap((event) => {
    if (event.kind !== 'tool-result' || !event.result.ok || !event.result.transaction?.id) return []
    const tx = event.result.transaction
    if (revertedTxIds.has(tx.id)) return []
    if (options.revertedEpisodes?.has(tx.episode)) return []
    const result = event.result
    const output = result.output as { remaining?: ToolCall } | undefined
    const committed = output?.remaining ?? event.call
    const batch = items(committed)
    return [{ key: signature(committed), committed, result, batch, used: new Set<number>() }]
  })

  return (call: ToolCall): RetryReuse | undefined => {
    const key = signature(call)
    const exact = saved.find(
      (row) =>
        row.key === key &&
        !row.used.size &&
        (options.document === undefined ||
          transactionStillValidOnDocument(call.toolName, row.result, options.document)),
    )
    // 试算或实际执行失败后，模型会修正整批参数再发。成功前不消耗已提交的项。
    const matches = new Map<(typeof saved)[number], Set<number>>()
    const pendingTempIdBindings: Array<readonly [string, string]> = []
    const ids: string[] = []
    let remaining: ToolCall | undefined
    if (exact) {
      exact.used.add(-1)
      const replayed =
        call.toolName === 'create_elements'
          ? resolveCreatedIds(exact.result)
          : [...exact.result.affectedIds]
      ids.push(...replayed)
      if (options.onReplayedTempId !== undefined) {
        for (const [tempId, realId] of collectCreateTempIdBindings(call, replayed)) {
          options.onReplayedTempId(tempId, realId)
        }
      }
    } else {
      const batch = items(call)
      if (!batch) return
      const rest = batch.list.filter((incomingItem, i) => {
        for (const row of saved) {
          if (!row.batch || row.batch.key !== batch.key || row.used.has(-1)) continue
          const pending = matches.get(row) ?? new Set<number>()
          let matchedPos = -1
          let matchedId: string | undefined
          for (let j = 0; j < row.batch.keys.length; j += 1) {
            if (row.batch.keys[j] !== batch.keys[i] || row.used.has(j) || pending.has(j)) continue
            const target = resolveBatchItemTarget(call.toolName, row.committed, row.result, j)
            if (target === undefined) continue
            if (
              options.document !== undefined &&
              !itemStillValidOnDocument(call.toolName, target, options.document)
            ) {
              continue
            }
            matchedPos = j
            matchedId = target.id
            break
          }
          if (matchedPos < 0 || matchedId === undefined) continue
          pending.add(matchedPos)
          matches.set(row, pending)
          ids.push(matchedId)
          if (
            call.toolName === 'create_elements' &&
            isPlainRecord(incomingItem) &&
            typeof incomingItem.tempId === 'string' &&
            incomingItem.tempId.trim() !== ''
          ) {
            pendingTempIdBindings.push([incomingItem.tempId, matchedId])
          }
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
    if (exact) return { result, replayedIds: ids }
    return {
      result,
      replayedIds: ids,
      ...(remaining === undefined ? {} : { remaining }),
      commitItems() {
        for (const [row, pending] of matches) {
          for (const index of pending) row.used.add(index)
        }
        if (options.onReplayedTempId !== undefined) {
          for (const [tempId, realId] of pendingTempIdBindings) {
            options.onReplayedTempId(tempId, realId)
          }
        }
      },
    }
  }
}
