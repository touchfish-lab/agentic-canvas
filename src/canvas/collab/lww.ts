/**
 * 元素与字段级 Last-Write-Wins (LWW) 冲突收敛器 (A6, D14, D15)
 *
 * 设计依据:
 * - 基于严格全序 `(hlc, actorId)` 构建满足交换律、结合律与幂等律的状态半格 (Join-Semilattice):
 *   1. 元素存活态由最新 `create` 水位与最新显式 `delete` 墓碑水位裁决 (`createMark > deleteMark`),
 *      彻底消除「一端先删(T1)收改(T2)丢弃修改、另一端先改(T2)收删(T1)丢弃删除」的双端永久脑裂,
 *      以及乱序 `delete(T2)` 早于 `create(T1)` 到达时丢失墓碑导致的僵尸复活;
 *   2. 存活元素的属性字段各自维护字段级最高 `(hlc, actorId)` 水位, 支持并发修改同一元素不同字段
 *      (如一端拖拽坐标、另一端修改文案)无损合并收敛;
 *   3. 悬空场景子元素与悬空连线在物化阶段统一裁剪, 乱序提前到达的合法连线在两端节点到齐后自动物化,
 *      保证任意网络乱序与重复投递下所有副本 `document.elements` 100% 强最终一致且满足结构不变量。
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

interface FieldValueRecord {
  readonly mark: ElementWatermark
  readonly value: unknown
}

interface ElementLatticeEntry {
  createSnap?: { readonly mark: ElementWatermark; readonly element: CanvasElement }
  deleteMark?: ElementWatermark
  maxSeenMark?: ElementWatermark
  readonly fields: Map<string, FieldValueRecord>
}

const BASELINE_WATERMARK: ElementWatermark = {
  hlc: { physical: 0, counter: 0 },
  actorId: '',
}

function maxWatermark(
  a: ElementWatermark | undefined,
  b: ElementWatermark | undefined,
): ElementWatermark | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return compareTransactionOrder(a, b) >= 0 ? a : b
}

function sameElementJson(
  left: CanvasElement | undefined,
  right: CanvasElement | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right
  return JSON.stringify(left) === JSON.stringify(right)
}

function buildUpdatePatch(current: CanvasElement, desired: CanvasElement): Partial<CanvasElement> {
  const patch: Record<string, unknown> = { ...desired }
  for (const key of Object.keys(current)) {
    if (!(key in desired)) {
      // sceneId 用可序列化空串墓碑,避免 JSON 事务流丢掉 undefined 后归属复活
      patch[key] = key === 'sceneId' ? '' : undefined
    }
  }
  return patch as Partial<CanvasElement>
}

/** 计算从当前 Store 元素字典迁移到半格物化目标字典的安全操作序列（先建节点再建连线，先删连线再删节点） */
function diffElementsToSafeOperations(
  currentElements: Readonly<Record<string, CanvasElement>>,
  desiredElements: Readonly<Record<string, CanvasElement>>,
): CanvasOperation[] {
  const createNodes: CanvasOperation[] = []
  const createConnectors: CanvasOperation[] = []
  const updates: CanvasOperation[] = []
  const deleteConnectors: CanvasOperation[] = []
  const deleteNodes: CanvasOperation[] = []

  const allIds = new Set([...Object.keys(currentElements), ...Object.keys(desiredElements)])
  for (const id of allIds) {
    const cur = currentElements[id]
    const next = desiredElements[id]
    if (sameElementJson(cur, next)) continue

    if (cur === undefined && next !== undefined) {
      if (isConnectorElement(next)) {
        createConnectors.push({ kind: 'create', element: next })
      } else {
        createNodes.push({ kind: 'create', element: next })
      }
    } else if (cur !== undefined && next === undefined) {
      if (isConnectorElement(cur)) {
        deleteConnectors.push({ kind: 'delete', elementId: id })
      } else {
        deleteNodes.push({ kind: 'delete', elementId: id })
      }
    } else if (cur !== undefined && next !== undefined) {
      if (cur.type !== next.type) {
        // 同 ID 跨类型重建：先删旧再建新
        if (isConnectorElement(cur)) deleteConnectors.push({ kind: 'delete', elementId: id })
        else deleteNodes.push({ kind: 'delete', elementId: id })
        if (isConnectorElement(next)) createConnectors.push({ kind: 'create', element: next })
        else createNodes.push({ kind: 'create', element: next })
      } else {
        updates.push({
          kind: 'update',
          elementId: id,
          patch: buildUpdatePatch(cur, next),
        })
      }
    }
  }

  return [...createNodes, ...createConnectors, ...updates, ...deleteConnectors, ...deleteNodes]
}

export class ElementLwwTracker {
  private readonly entries = new Map<string, ElementLatticeEntry>()
  private readonly baselineElements = new Map<string, CanvasElement>()
  private readonly seenTransactionIds = new Set<string>()

  private getOrCreateEntry(id: string): ElementLatticeEntry {
    let entry = this.entries.get(id)
    if (entry === undefined) {
      entry = { fields: new Map() }
      this.entries.set(id, entry)
    }
    return entry
  }

  /** 捕获 Store 初始未通过事务记录的基线元素（如从持久化文档直接初始化的元素） */
  private captureStoreBaselines(elements: Readonly<Record<string, CanvasElement>>): void {
    for (const [id, elem] of Object.entries(elements)) {
      const entry = this.entries.get(id)
      if (
        !this.baselineElements.has(id) &&
        entry?.createSnap === undefined &&
        entry?.deleteMark === undefined
      ) {
        this.baselineElements.set(id, elem)
      }
    }
  }

  /** 从已有事务列表初始化水位线(切换画布或本地恢复后同步记录) */
  hydrateFromTransactions(transactions: readonly AttributedTransaction[]): void {
    this.entries.clear()
    this.seenTransactionIds.clear()
    for (const tx of transactions) {
      this.recordTransaction(tx)
    }
  }

  hasSeenTransaction(transactionId: string): boolean {
    return this.seenTransactionIds.has(transactionId)
  }

  getWatermark(elementId: string): ElementWatermark | undefined {
    return this.entries.get(elementId)?.maxSeenMark
  }

  /** 将一条事务摄入半格状态，返回其中完全被本地更高水位压制的元素 ID 列表 */
  private ingestTransaction(tx: AttributedTransaction): string[] {
    this.seenTransactionIds.add(tx.id)
    const incoming: ElementWatermark = { hlc: tx.hlc, actorId: tx.actorId }
    const skippedElementIds: string[] = []

    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const raw = op.element as CanvasElement | undefined
        const id = typeof raw?.id === 'string' ? raw.id : ''
        if (!id || !raw || typeof raw !== 'object') continue
        const entry = this.getOrCreateEntry(id)
        const prevMax = entry.maxSeenMark
        entry.maxSeenMark = maxWatermark(entry.maxSeenMark, incoming)

        const beatenByCreate =
          entry.createSnap !== undefined &&
          compareTransactionOrder(entry.createSnap.mark, incoming) > 0
        const beatenByDelete =
          entry.deleteMark !== undefined && compareTransactionOrder(entry.deleteMark, incoming) >= 0

        if (!beatenByCreate) {
          entry.createSnap = { mark: incoming, element: raw }
        }
        if (
          beatenByCreate ||
          beatenByDelete ||
          (prevMax !== undefined && compareTransactionOrder(prevMax, incoming) > 0)
        ) {
          skippedElementIds.push(id)
        }
      } else if (op.kind === 'update') {
        const id = op.elementId
        if (!id) continue
        const patch = op.patch as Record<string, unknown> | undefined
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          skippedElementIds.push(id)
          continue
        }
        const entry = this.getOrCreateEntry(id)
        entry.maxSeenMark = maxWatermark(entry.maxSeenMark, incoming)

        let anyFieldWon = false
        for (const [key, value] of Object.entries(patch)) {
          if (key === 'id' || key === 'type') continue
          const prevField = entry.fields.get(key)
          const createMark =
            entry.createSnap?.mark ??
            (this.baselineElements.has(id) ? BASELINE_WATERMARK : undefined)

          const beatsPrevField =
            prevField === undefined || compareTransactionOrder(incoming, prevField.mark) >= 0
          const beatsCreate =
            createMark === undefined || compareTransactionOrder(incoming, createMark) >= 0

          if (beatsPrevField) {
            entry.fields.set(key, { mark: incoming, value })
            if (beatsCreate) {
              anyFieldWon = true
            }
          }
        }

        const currentlyDeleted =
          entry.deleteMark !== undefined &&
          (entry.createSnap === undefined
            ? !this.baselineElements.has(id) ||
              compareTransactionOrder(entry.deleteMark, BASELINE_WATERMARK) >= 0
            : compareTransactionOrder(entry.deleteMark, entry.createSnap.mark) >= 0)

        if (!anyFieldWon || currentlyDeleted) {
          skippedElementIds.push(id)
        }
      } else if (op.kind === 'delete') {
        const id = op.elementId
        if (!id) continue
        const entry = this.getOrCreateEntry(id)
        entry.maxSeenMark = maxWatermark(entry.maxSeenMark, incoming)

        if (
          entry.deleteMark !== undefined &&
          compareTransactionOrder(entry.deleteMark, incoming) > 0
        ) {
          skippedElementIds.push(id)
          continue
        }
        entry.deleteMark = incoming
        if (
          entry.createSnap !== undefined &&
          compareTransactionOrder(entry.createSnap.mark, incoming) > 0
        ) {
          skippedElementIds.push(id)
        }
      }
    }

    return skippedElementIds
  }

  /** 根据半格状态确定性物化当前存活且结构合法的全部元素 */
  private materializeElements(): Record<string, CanvasElement> {
    const rawAlive: Record<string, CanvasElement> = {}
    const allIds = new Set([...this.baselineElements.keys(), ...this.entries.keys()])

    for (const id of allIds) {
      const entry = this.entries.get(id)
      const baseSnap =
        entry?.createSnap ??
        (this.baselineElements.has(id)
          ? { mark: BASELINE_WATERMARK, element: this.baselineElements.get(id)! }
          : undefined)
      if (baseSnap === undefined) continue

      if (
        entry?.deleteMark !== undefined &&
        compareTransactionOrder(entry.deleteMark, baseSnap.mark) >= 0
      ) {
        continue
      }

      const merged: Record<string, unknown> = { ...baseSnap.element }
      if (entry !== undefined) {
        for (const [key, fieldRec] of entry.fields.entries()) {
          if (compareTransactionOrder(fieldRec.mark, baseSnap.mark) >= 0) {
            if (fieldRec.value === undefined || (key === 'sceneId' && fieldRec.value === '')) {
              delete merged[key]
            } else {
              merged[key] = fieldRec.value
            }
          }
        }
      }
      rawAlive[id] = merged as unknown as CanvasElement
    }

    // 1. 裁剪父 scene 已不存在的受控子元素
    for (const [id, elem] of Object.entries(rawAlive)) {
      const sceneId = (elem as { sceneId?: unknown }).sceneId
      if (typeof sceneId === 'string' && rawAlive[sceneId]?.type !== 'scene') {
        delete rawAlive[id]
      }
    }

    // 2. 裁剪端点缺失、自环或指向非法类型的连线，确保满足 checkStructureInvariants
    for (const [id, elem] of Object.entries(rawAlive)) {
      if (!isConnectorElement(elem)) continue
      const from = rawAlive[elem.fromId]
      const to = rawAlive[elem.toId]
      const validEndpoint = (node: CanvasElement | undefined): boolean =>
        node !== undefined && node.type !== 'connector' && node.type !== 'scene'
      if (elem.fromId === elem.toId || !validEndpoint(from) || !validEndpoint(to)) {
        delete rawAlive[id]
      }
    }

    return rawAlive
  }

  /** 记录一条已生效本地/远端事务的元素水位线 */
  recordTransaction(tx: AttributedTransaction): void {
    this.ingestTransaction(tx)
  }

  /**
   * 裁决并应用一条远端归因事务:
   * 1. 校验归因结构合法性
   * 2. 推进本地 HLC 时钟 (`nextHlcRemote`)
   * 3. 摄入半格状态并计算目标物化元素集，生成安全差分操作原子写入 Store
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

    const currentElements = store.getDocument().elements
    this.captureStoreBaselines(currentElements)

    if (this.seenTransactionIds.has(remoteTx.id)) {
      return { applied: false, skippedElementIds: [] }
    }

    const existingTxs = store.getSnapshot().transactions
    if (existingTxs.some((item) => item.id === remoteTx.id)) {
      this.recordTransaction(remoteTx)
      return { applied: false, skippedElementIds: [] }
    }

    // 确保 Store 中尚未摄入半格的历史本地事务已同步记录
    for (const localTx of existingTxs) {
      if (!this.seenTransactionIds.has(localTx.id)) {
        this.ingestTransaction(localTx)
      }
    }

    const skippedElementIds = this.ingestTransaction(remoteTx)
    const desiredElements = this.materializeElements()
    const safeOps = diffElementsToSafeOperations(currentElements, desiredElements)

    if (safeOps.length === 0) {
      for (const op of remoteTx.operations) {
        if (op.kind === 'create' && isConnectorElement(op.element as CanvasElement)) {
          const cid = (op.element as CanvasElement).id
          if (!skippedElementIds.includes(cid)) skippedElementIds.push(cid)
        }
      }
      return { applied: false, skippedElementIds }
    }

    try {
      const effectiveTx: AttributedTransaction = {
        ...remoteTx,
        operations: safeOps,
      }
      store.applyTransaction(effectiveTx)
      return { applied: true, skippedElementIds }
    } catch {
      // 远端异常负载不破坏本地画布 (安全边界要求)
      return { applied: false, skippedElementIds }
    }
  }
}
