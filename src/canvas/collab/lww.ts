/**
 * 元素级 Last-Write-Wins (LWW) 冲突收敛器 (A6, D14, D15)
 *
 * 设计依据:
 * - 不引入 CRDT (D15): 所有冲突在客户端 Store 边界基于归因事务的 `(hlc, actorId)` 全序裁决
 * - 收到远端事务时先通过 `clock.receive(remoteTx.hlc)` 推进本地逻辑时钟 (D14)
 * - 对单元素并发 `update` / `delete` / `create`, 仅当远端水位线严格新于本地已知水位线时生效;
 *   被本地更新操作超越的陈旧单元素操作会被自动过滤, 其余有效操作仍以单条归因事务原子写入 Store
 */

import type { CanvasElement } from '../../shared/element'
import { isConnectorElement } from '../../shared/element'
import type { CanvasStore } from '../../shared/store'
import {
  type AttributedTransaction,
  type CanvasOperation,
  type HlcTimestamp,
  compareTransactionOrder,
  validateTransactionAttribution,
} from '../../shared/transaction'
import type { LocalHlcClock } from '../interactions/userTransactions'

export interface ElementWatermark {
  readonly hlc: HlcTimestamp
  readonly actorId: string
}

export interface LwwApplyOutcome {
  readonly applied: boolean
  readonly skippedElementIds: readonly string[]
}

/** 在元素草稿字典中执行删除并同步清理关联子元素与连线 */
function cascadeDeleteInDraft(draft: Record<string, CanvasElement>, rootId: string): string[] {
  const target = draft[rootId]
  if (target === undefined) return []
  delete draft[rootId]

  const removedIds = new Set<string>([rootId])
  if (target.type === 'scene') {
    for (const [key, elem] of Object.entries(draft)) {
      if ((elem as { sceneId?: string }).sceneId === rootId) {
        delete draft[key]
        removedIds.add(key)
      }
    }
  }

  for (const [key, elem] of Object.entries(draft)) {
    if (isConnectorElement(elem) && (removedIds.has(elem.fromId) || removedIds.has(elem.toId))) {
      delete draft[key]
      removedIds.add(key)
    }
  }

  return Array.from(removedIds)
}

function mergePatchToElement(
  existing: CanvasElement,
  patch: Record<string, unknown>,
): CanvasElement {
  const next = { ...existing, ...patch } as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete next[key]
    }
  }
  return next as unknown as CanvasElement
}

export class ElementLwwTracker {
  private readonly watermarks = new Map<string, ElementWatermark>()
  private readonly seenTransactionIds = new Set<string>()

  /** 从已有事务列表初始化水位线(切换画布或本地恢复后同步记录) */
  hydrateFromTransactions(transactions: readonly AttributedTransaction[]): void {
    this.watermarks.clear()
    this.seenTransactionIds.clear()
    for (const tx of transactions) {
      this.recordTransaction(tx)
    }
  }

  hasSeenTransaction(transactionId: string): boolean {
    return this.seenTransactionIds.has(transactionId)
  }

  getWatermark(elementId: string): ElementWatermark | undefined {
    return this.watermarks.get(elementId)
  }

  private bumpWatermark(elementId: string, candidate: ElementWatermark): void {
    if (!elementId) return
    const existing = this.watermarks.get(elementId)
    if (existing === undefined || compareTransactionOrder(candidate, existing) >= 0) {
      this.watermarks.set(elementId, candidate)
    }
  }

  /** 记录一条已生效本地/远端事务的元素水位线 */
  recordTransaction(tx: AttributedTransaction): void {
    this.seenTransactionIds.add(tx.id)
    const candidate: ElementWatermark = { hlc: tx.hlc, actorId: tx.actorId }
    for (const op of tx.operations) {
      const targetId =
        op.kind === 'create'
          ? typeof (op.element as { id?: unknown }).id === 'string'
            ? ((op.element as { id: string }).id ?? '')
            : ''
          : op.elementId
      if (!targetId) continue
      this.bumpWatermark(targetId, candidate)
    }
  }

  /**
   * 裁决并应用一条远端归因事务:
   * 1. 校验归因结构合法性
   * 2. 推进本地 HLC 时钟 (`nextHlcRemote`)
   * 3. 幂等去重 + 按元素级 `(hlc, actorId)` 全序过滤陈旧操作
   * 4. 基于元素草稿字典模拟级联删除, 清理因并发删除而失去端点的悬挂连线操作, 保护结构不变量
   */
  applyRemoteTransaction(
    store: CanvasStore,
    remoteTx: AttributedTransaction,
    clock: LocalHlcClock,
  ): LwwApplyOutcome {
    const attr = validateTransactionAttribution(remoteTx)
    if (!attr.ok) {
      return { applied: false, skippedElementIds: [] }
    }

    // D14: 无论操作最终是否胜出, 收到合法远端 HLC 即推进本地逻辑时钟
    clock.receive(remoteTx.hlc)

    if (this.seenTransactionIds.has(remoteTx.id)) {
      return { applied: false, skippedElementIds: [] }
    }

    const existingTxs = store.getSnapshot().transactions
    if (existingTxs.some((item) => item.id === remoteTx.id)) {
      this.recordTransaction(remoteTx)
      return { applied: false, skippedElementIds: [] }
    }

    const incomingOrder: ElementWatermark = { hlc: remoteTx.hlc, actorId: remoteTx.actorId }
    const currentElements = store.getDocument().elements
    const draft: Record<string, CanvasElement> = { ...currentElements }
    const candidateOps: CanvasOperation[] = []
    const skippedElementIds: string[] = []
    const cascadeDeletedIds = new Set<string>()

    for (const op of remoteTx.operations) {
      if (op.kind === 'create') {
        const raw = op.element as Partial<CanvasElement>
        const id = typeof raw?.id === 'string' ? raw.id : ''
        if (!id) continue
        const localMark = this.watermarks.get(id)
        if (localMark !== undefined && compareTransactionOrder(localMark, incomingOrder) > 0) {
          skippedElementIds.push(id)
          continue
        }
        if (draft[id] !== undefined) {
          // 同 ID 元素已存在且远端水位更新: 转为全字段覆盖 update
          const { id: _sameId, type: _sameType, ...patch } = raw as Record<string, unknown>
          void _sameId
          void _sameType
          draft[id] = mergePatchToElement(draft[id], patch)
          candidateOps.push({ kind: 'update', elementId: id, patch })
        } else {
          draft[id] = raw as CanvasElement
          candidateOps.push(op)
        }
      } else if (op.kind === 'update') {
        const id = op.elementId
        const localMark = this.watermarks.get(id)
        if (localMark !== undefined && compareTransactionOrder(localMark, incomingOrder) > 0) {
          skippedElementIds.push(id)
          continue
        }
        // 目标元素若已被本地更新的删除操作移除, 跳过该陈旧修改
        const existing = draft[id]
        if (existing === undefined) {
          skippedElementIds.push(id)
          continue
        }
        const patch = op.patch as Record<string, unknown>
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          skippedElementIds.push(id)
          continue
        }
        draft[id] = mergePatchToElement(existing, patch)
        candidateOps.push(op)
      } else if (op.kind === 'delete') {
        const id = op.elementId
        const localMark = this.watermarks.get(id)
        if (localMark !== undefined && compareTransactionOrder(localMark, incomingOrder) > 0) {
          skippedElementIds.push(id)
          continue
        }
        if (draft[id] === undefined) {
          continue
        }
        for (const removedId of cascadeDeleteInDraft(draft, id)) {
          cascadeDeletedIds.add(removedId)
        }
        candidateOps.push(op)
      }
    }

    // 过滤因并发删除导致端点缺失的远端新建/更新连线, 保护同批合法操作顺利写入 Store
    const safeOps: CanvasOperation[] = []
    const rejectedCreatedIds = new Set<string>()
    for (const op of candidateOps) {
      if (op.kind === 'create') {
        const elem = op.element as CanvasElement
        if (
          isConnectorElement(elem) &&
          (draft[elem.fromId] === undefined || draft[elem.toId] === undefined)
        ) {
          skippedElementIds.push(elem.id)
          rejectedCreatedIds.add(elem.id)
          if (draft[elem.id] !== undefined) {
            delete draft[elem.id]
          }
          continue
        }
        safeOps.push(op)
      } else if (op.kind === 'update') {
        if (rejectedCreatedIds.has(op.elementId)) {
          continue
        }
        const latest = draft[op.elementId]
        if (
          latest !== undefined &&
          isConnectorElement(latest) &&
          (draft[latest.fromId] === undefined || draft[latest.toId] === undefined)
        ) {
          skippedElementIds.push(op.elementId)
          if (currentElements[op.elementId] !== undefined) {
            // 已存在连线的新端点已被并发删除: 在本端等价执行清理以收敛双端终态
            for (const removedId of cascadeDeleteInDraft(draft, op.elementId)) {
              cascadeDeletedIds.add(removedId)
            }
            safeOps.push({ kind: 'delete', elementId: op.elementId })
          } else if (draft[op.elementId] !== undefined) {
            delete draft[op.elementId]
          }
          continue
        }
        safeOps.push(op)
      } else {
        if (rejectedCreatedIds.has(op.elementId)) {
          continue
        }
        safeOps.push(op)
      }
    }

    this.seenTransactionIds.add(remoteTx.id)

    if (safeOps.length === 0) {
      return { applied: false, skippedElementIds }
    }

    try {
      const effectiveTx: AttributedTransaction =
        safeOps.length === remoteTx.operations.length
          ? remoteTx
          : { ...remoteTx, operations: safeOps }
      store.applyTransaction(effectiveTx)
      this.recordTransaction(effectiveTx)
      for (const removedId of cascadeDeletedIds) {
        this.bumpWatermark(removedId, incomingOrder)
      }
      return { applied: true, skippedElementIds }
    } catch {
      // 远端异常负载不破坏本地画布 (安全边界要求)
      return { applied: false, skippedElementIds }
    }
  }
}
