import { detectKeyboardPlatform } from './shortcutLabel'
/**
 * 画布撤销/重做与按轮次定向回退:以事务为粒度生成逆向与重放事务,完整保留增量历史。
 *
 * 规格依据:canvas-store「撤销语义」要求撤销本身作为一条广播事务提交。
 * 这里用事务前后文档差异生成逆向 patch;同一 episode 的多条事务合并为一次撤销,
 * 并支持针对指定 episode 定向生成逆向事务回退。
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CanvasDocument, CanvasElement } from '../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../shared/transaction'
import { LOCAL_USER_ACTOR_ID, localUserHlcClock } from '../canvas/interactions/userTransactions'
import { hasOpenModal } from '../canvas/interactions/modalGuard'
import { resolveActiveTransactions } from '../canvas/attribution'
import { emitCanvasObservation } from '../canvas/events'
import type { CanvasStore } from '../shared/store'
import { createId } from '../shared/id'

const MAX_HISTORY = 50

interface UndoFrame {
  readonly episode: string
  transactionIds: string[]
  /** 按应用顺序排列的逆向操作 */
  inverse: CanvasOperation[]
  /** 按应用顺序排列的正向操作 */
  forward: CanvasOperation[]
  undoTransactionId?: string
}

export interface EpisodeRevertResult {
  readonly ok: boolean
  readonly message?: string
}

export interface EpisodeRevertPreview {
  readonly canRevert: boolean
  readonly affectedCount: number
  readonly createCount: number
  readonly updateCount: number
  readonly deleteCount: number
  readonly message?: string
}

export interface CanvasUndoControls {
  readonly undo: () => void
  readonly redo: () => void
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly previewEpisodeRevert: (episode: string) => EpisodeRevertPreview
  readonly previewEpisodesRevert: (episodes: readonly string[]) => EpisodeRevertPreview
  readonly revertEpisode: (episode: string) => EpisodeRevertResult
  readonly revertEpisodes: (episodes: readonly string[]) => EpisodeRevertResult
  readonly revertedEpisodes: ReadonlySet<string>
}

function sameElement(left: CanvasElement | undefined, right: CanvasElement | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  if (left === right) return true
  return JSON.stringify(left) === JSON.stringify(right)
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  return JSON.stringify(left) === JSON.stringify(right)
}

/** 构造完整元素还原补丁:将当前对象上新增且目标快照中不存在的可选字段显式设为 undefined 以便移除 */
function buildRestorePatch(target: CanvasElement, current: CanvasElement): Partial<CanvasElement> {
  const patch: Record<string, unknown> = { ...target }
  for (const key of Object.keys(current)) {
    if (!(key in target)) {
      patch[key] = key === 'sceneId' ? '' : undefined
    }
  }
  return patch as Partial<CanvasElement>
}

function applyPatchToElement(
  existing: CanvasElement,
  patch: Record<string, unknown>,
): CanvasElement {
  const merged = { ...existing, ...patch } as unknown as Record<string, unknown>
  for (const [key, value] of Object.entries(patch)) {
    // sceneId 空串是可序列化墓碑,与 Store / LWW 同口径视为删除字段
    if (value === undefined || (key === 'sceneId' && value === '')) {
      delete merged[key]
    }
  }
  return merged as unknown as CanvasElement
}

function inverseOperations(before: CanvasDocument, after: CanvasDocument): CanvasOperation[] {
  const creates: CanvasOperation[] = []
  const updates: CanvasOperation[] = []
  const deletes: CanvasOperation[] = []
  const ids = new Set([...Object.keys(before.elements), ...Object.keys(after.elements)])

  for (const id of ids) {
    const beforeElement = before.elements[id]
    const afterElement = after.elements[id]
    if (sameElement(beforeElement, afterElement)) continue
    if (beforeElement === undefined && afterElement !== undefined) {
      deletes.push({ kind: 'delete', elementId: id })
    } else if (beforeElement !== undefined && afterElement === undefined) {
      creates.push({ kind: 'create', element: beforeElement })
    } else if (beforeElement !== undefined && afterElement !== undefined) {
      updates.push({
        kind: 'update',
        elementId: id,
        patch: buildRestorePatch(beforeElement, afterElement),
      })
    }
  }

  // 恢复节点后再恢复连线;删除时先删连线再删节点,保证 store 不变量始终成立
  const createNodes = creates.filter(
    (operation) => operation.kind === 'create' && operation.element.type !== 'connector',
  )
  const createConnectors = creates.filter(
    (operation) => operation.kind === 'create' && operation.element.type === 'connector',
  )
  const deleteConnectors = deletes.filter((operation) => {
    if (operation.kind !== 'delete') return false
    return after.elements[operation.elementId]?.type === 'connector'
  })
  const deleteNodes = deletes.filter((operation) => {
    if (operation.kind !== 'delete') return false
    return after.elements[operation.elementId]?.type !== 'connector'
  })
  return [...createNodes, ...createConnectors, ...updates, ...deleteConnectors, ...deleteNodes]
}

function makeFrame(
  transaction: AttributedTransaction,
  before: CanvasDocument,
  after: CanvasDocument,
): UndoFrame | undefined {
  const inverse = inverseOperations(before, after)
  if (inverse.length === 0) return undefined
  return {
    episode: transaction.episode,
    transactionIds: [transaction.id],
    inverse,
    forward: [...transaction.operations],
  }
}

function mergeFrame(previous: UndoFrame, next: UndoFrame): UndoFrame {
  return {
    episode: previous.episode,
    transactionIds: [...previous.transactionIds, ...next.transactionIds],
    // 逆序撤销:后发生的事务先回退
    inverse: [...next.inverse, ...previous.inverse],
    forward: [...previous.forward, ...next.forward],
    ...(previous.undoTransactionId === undefined
      ? {}
      : { undoTransactionId: previous.undoTransactionId }),
  }
}

/** 推导事务流中已被有效撤销的正向 episode 集合 */
function computeRevertedEpisodes(
  transactions: readonly AttributedTransaction[],
): ReadonlySet<string> {
  const active = resolveActiveTransactions(transactions)
  const activeTxIds = new Set(active.map((tx) => tx.id))
  const totalByEp = new Map<string, number>()
  const activeByEp = new Map<string, number>()

  for (const tx of transactions) {
    if (tx.reverts !== undefined && tx.reverts.length > 0) continue
    totalByEp.set(tx.episode, (totalByEp.get(tx.episode) ?? 0) + 1)
    if (activeTxIds.has(tx.id)) {
      activeByEp.set(tx.episode, (activeByEp.get(tx.episode) ?? 0) + 1)
    }
  }

  const reverted = new Set<string>()
  for (const [ep, total] of totalByEp.entries()) {
    if (total > 0 && (activeByEp.get(ep) ?? 0) === 0) {
      reverted.add(ep)
    }
  }
  return reverted
}

interface PartialBaselineEntry {
  readonly fields: Map<string, unknown>
  readonly missingFields: Set<string>
  hadDeleteWithoutBaseline: boolean
}

export interface EpisodeRevertPlan {
  readonly targetTxIds: readonly string[]
  readonly operations: readonly CanvasOperation[]
  readonly preview: EpisodeRevertPreview
}

const EMPTY_PREVIEW: EpisodeRevertPreview = {
  canRevert: false,
  affectedCount: 0,
  createCount: 0,
  updateCount: 0,
  deleteCount: 0,
  message: '该轮次操作已撤回或不存在有效变更',
}

/**
 * 通过事务流重演构造单个或多个 episode（如同一指令历次重试）的安全逆向操作列表。
 * 区分「本轮在窗口内新建」与「创生事务已超出 200 条历史窗口的既有元素」,
 * 避免对截断窗口外的既有元素误执行删除。
 */
export function buildEpisodesRevertPlan(
  transactions: readonly AttributedTransaction[],
  liveDocument: CanvasDocument,
  targetEpisodes: readonly string[],
): EpisodeRevertPlan {
  const episodeSet = new Set(targetEpisodes.filter((ep) => ep.trim() !== ''))
  if (episodeSet.size === 0) {
    return { targetTxIds: [], operations: [], preview: EMPTY_PREVIEW }
  }
  const active = resolveActiveTransactions(transactions)
  const targetTxs = active.filter((tx) => episodeSet.has(tx.episode))
  if (targetTxs.length === 0) {
    return { targetTxIds: [], operations: [], preview: EMPTY_PREVIEW }
  }
  const targetTxSet = new Set(targetTxs.map((tx) => tx.id))

  const sim: Record<string, CanvasElement> = {}
  const knownFields = new Map<string, Record<string, unknown>>()
  const seenPreTargetTouch = new Set<string>()
  const fullPre = new Map<string, CanvasElement | undefined>()
  const partialPre = new Map<string, PartialBaselineEntry>()
  const targetUpdatedOnlyFields = new Map<string, Set<string>>()
  const targetCreateOrDeleteIds = new Set<string>()

  const getOrInitPartial = (id: string): PartialBaselineEntry => {
    let entry = partialPre.get(id)
    if (entry === undefined) {
      entry = { fields: new Map(), missingFields: new Set(), hadDeleteWithoutBaseline: false }
      partialPre.set(id, entry)
    }
    return entry
  }

  for (const tx of transactions) {
    const isTarget = targetTxSet.has(tx.id)
    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const element = op.element as CanvasElement
        if (typeof element?.id !== 'string') continue
        if (isTarget) {
          targetCreateOrDeleteIds.add(element.id)
          if (!fullPre.has(element.id) && !partialPre.has(element.id)) {
            const baseline = sim[element.id]
            if (baseline !== undefined) {
              fullPre.set(element.id, baseline)
            } else if (!seenPreTargetTouch.has(element.id)) {
              // 仅在本轮首次新建且历史中从未出现过的元素允许按新建撤回(删除)
              fullPre.set(element.id, undefined)
            } else {
              getOrInitPartial(element.id).hadDeleteWithoutBaseline = true
            }
          }
        } else {
          seenPreTargetTouch.add(element.id)
          knownFields.delete(element.id)
        }
        sim[element.id] = element
      } else if (op.kind === 'update') {
        const patch = op.patch as Record<string, unknown>
        if (isTarget) {
          let touched = targetUpdatedOnlyFields.get(op.elementId)
          if (touched === undefined) {
            touched = new Set<string>()
            targetUpdatedOnlyFields.set(op.elementId, touched)
          }
          for (const field of Object.keys(patch)) {
            touched.add(field)
          }
        }
        if (isTarget && !fullPre.has(op.elementId)) {
          const baseline = sim[op.elementId]
          if (baseline !== undefined && !partialPre.has(op.elementId)) {
            fullPre.set(op.elementId, baseline)
          } else {
            const entry = getOrInitPartial(op.elementId)
            const priorFields = knownFields.get(op.elementId)
            for (const field of Object.keys(patch)) {
              if (entry.fields.has(field) || entry.missingFields.has(field)) continue
              if (
                priorFields !== undefined &&
                Object.prototype.hasOwnProperty.call(priorFields, field)
              ) {
                entry.fields.set(field, priorFields[field])
              } else {
                entry.missingFields.add(field)
              }
            }
          }
        } else if (!isTarget) {
          seenPreTargetTouch.add(op.elementId)
          if (sim[op.elementId] === undefined) {
            const nextKnown = { ...(knownFields.get(op.elementId) ?? {}) }
            for (const [key, value] of Object.entries(patch)) {
              nextKnown[key] = value
            }
            knownFields.set(op.elementId, nextKnown)
          }
        }
        const existing = sim[op.elementId]
        if (existing !== undefined) {
          sim[op.elementId] = applyPatchToElement(existing, patch)
        }
      } else if (op.kind === 'delete') {
        const removed = sim[op.elementId]
        if (isTarget) {
          targetCreateOrDeleteIds.add(op.elementId)
        }
        if (isTarget && !fullPre.has(op.elementId)) {
          if (removed !== undefined && !partialPre.has(op.elementId)) {
            fullPre.set(op.elementId, removed)
          } else {
            getOrInitPartial(op.elementId).hadDeleteWithoutBaseline = true
          }
        } else if (!isTarget) {
          seenPreTargetTouch.add(op.elementId)
          knownFields.delete(op.elementId)
        }
        delete sim[op.elementId]
        if (removed?.type === 'scene') {
          for (const [key, elem] of Object.entries(sim)) {
            if (elem.sceneId === op.elementId) {
              if (isTarget) targetCreateOrDeleteIds.add(key)
              if (isTarget && !fullPre.has(key) && !partialPre.has(key)) {
                fullPre.set(key, elem)
              }
              delete sim[key]
            }
          }
        }
        for (const [key, elem] of Object.entries(sim)) {
          if (
            elem.type === 'connector' &&
            (elem.fromId === op.elementId || elem.toId === op.elementId)
          ) {
            if (isTarget) targetCreateOrDeleteIds.add(key)
            if (isTarget && !fullPre.has(key) && !partialPre.has(key)) {
              fullPre.set(key, elem)
            }
            delete sim[key]
          }
        }
      }
    }
  }

  const createNodes: CanvasOperation[] = []
  const createConnectors: CanvasOperation[] = []
  const updates: Extract<CanvasOperation, { kind: 'update' }>[] = []
  const deleteIds = new Set<string>()
  const restoredIds = new Set<string>()
  let missingBaselineCount = 0

  for (const [id, pre] of fullPre.entries()) {
    const live = liveDocument.elements[id]
    if (pre === undefined) {
      if (live !== undefined) {
        deleteIds.add(id)
      }
    } else if (live === undefined) {
      if (pre.type === 'connector') {
        createConnectors.push({ kind: 'create', element: pre })
      } else {
        createNodes.push({ kind: 'create', element: pre })
        restoredIds.add(id)
      }
    } else if (!sameElement(pre, live)) {
      const touchedFields = !targetCreateOrDeleteIds.has(id)
        ? targetUpdatedOnlyFields.get(id)
        : undefined
      if (touchedFields !== undefined && touchedFields.size > 0) {
        // 目标轮次仅对既有元素做了局部更新时，只回退被该轮次改过的字段，保留人工对其它字段（如文案）的后续编辑
        const scopedPatch: Record<string, unknown> = {}
        const preRecord = pre as unknown as Record<string, unknown>
        const liveRecord = live as unknown as Record<string, unknown>
        for (const field of touchedFields) {
          if (sameValue(preRecord[field], liveRecord[field])) continue
          if (Object.prototype.hasOwnProperty.call(preRecord, field)) {
            scopedPatch[field] = preRecord[field]
          } else {
            scopedPatch[field] = field === 'sceneId' ? '' : undefined
          }
        }
        if (Object.keys(scopedPatch).length > 0) {
          updates.push({
            kind: 'update',
            elementId: id,
            patch: scopedPatch as Partial<CanvasElement>,
          })
        }
      } else {
        updates.push({ kind: 'update', elementId: id, patch: buildRestorePatch(pre, live) })
      }
    }
  }

  for (const [id, info] of partialPre.entries()) {
    if (info.hadDeleteWithoutBaseline) {
      missingBaselineCount += 1
    }
    if (info.missingFields.size > 0) {
      missingBaselineCount += info.missingFields.size
    }
    const live = liveDocument.elements[id]
    if (live !== undefined && info.fields.size > 0) {
      const partialPatch: Record<string, unknown> = {}
      for (const [field, previousValue] of info.fields.entries()) {
        const currentValue = (live as unknown as Record<string, unknown>)[field]
        if (!sameValue(previousValue, currentValue)) {
          partialPatch[field] = previousValue
        }
      }
      if (Object.keys(partialPatch).length > 0) {
        updates.push({ kind: 'update', elementId: id, patch: partialPatch })
      }
    }
  }

  // 插单撤回时先把原连线接回旧节点，再按还原后的端点判断哪些连线会级联删除。
  const patches = new Map(updates.map(({ elementId, patch }) => [elementId, patch]))
  for (const elem of Object.values(liveDocument.elements)) {
    if (elem.type !== 'connector') continue
    const patch = patches.get(elem.id)
    const restored = patch ? applyPatchToElement(elem, patch) : elem
    if (
      restored.type === 'connector' &&
      (deleteIds.has(restored.fromId) || deleteIds.has(restored.toId))
    ) {
      deleteIds.add(elem.id)
    }
  }

  const validCreateConnectors = createConnectors.filter((op) => {
    if (op.kind !== 'create' || op.element.type !== 'connector') return false
    const conn = op.element as import('../shared/element').ConnectorElement
    const fromOk =
      (liveDocument.elements[conn.fromId] !== undefined && !deleteIds.has(conn.fromId)) ||
      restoredIds.has(conn.fromId)
    const toOk =
      (liveDocument.elements[conn.toId] !== undefined && !deleteIds.has(conn.toId)) ||
      restoredIds.has(conn.toId)
    return fromOk && toOk
  })

  const deleteConnectors: CanvasOperation[] = []
  const deleteNodes: CanvasOperation[] = []
  for (const id of deleteIds) {
    const live = liveDocument.elements[id]
    if (live === undefined) continue
    if (live.type === 'connector') deleteConnectors.push({ kind: 'delete', elementId: id })
    else deleteNodes.push({ kind: 'delete', elementId: id })
  }

  const operations = [
    ...createNodes,
    ...validCreateConnectors,
    ...updates,
    ...deleteConnectors,
    ...deleteNodes,
  ]
  const createCount = createNodes.length + validCreateConnectors.length
  const updateCount = updates.length
  const deleteCount = deleteConnectors.length + deleteNodes.length

  if (operations.length === 0) {
    return {
      targetTxIds: [],
      operations: [],
      preview: {
        ...EMPTY_PREVIEW,
        ...(missingBaselineCount > 0
          ? { message: '该轮次依赖的早期基准事务已超出历史保留窗口，无法回退' }
          : {}),
      },
    }
  }

  const message =
    missingBaselineCount > 0 ? '部分字段基准已超出历史保留窗口，已回退可追溯的变更' : undefined
  return {
    targetTxIds: targetTxs.map((tx) => tx.id),
    operations,
    preview: {
      canRevert: true,
      affectedCount: createCount + updateCount + deleteCount,
      createCount,
      updateCount,
      deleteCount,
      ...(message === undefined ? {} : { message }),
    },
  }
}

export function buildEpisodeRevertPlan(
  transactions: readonly AttributedTransaction[],
  liveDocument: CanvasDocument,
  targetEpisode: string,
): EpisodeRevertPlan {
  return buildEpisodesRevertPlan(transactions, liveDocument, [targetEpisode])
}

export function useCanvasUndo(
  store: CanvasStore,
  canvasId?: string,
  actorId: string = LOCAL_USER_ACTOR_ID,
): CanvasUndoControls {
  const undoStack = useRef<UndoFrame[]>([])
  const redoStack = useRef<UndoFrame[]>([])
  const lastDocument = useRef(store.getDocument())
  const applying = useRef(false)
  const [version, setVersion] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  const transactions = useSyncExternalStore(
    useCallback((onStoreChange) => store.subscribe(() => onStoreChange()), [store]),
    () => store.getSnapshot().transactions,
  )
  const revertedEpisodes = useMemo(() => computeRevertedEpisodes(transactions), [transactions])

  const syncFlags = useCallback(() => {
    setCanUndo(undoStack.current.length > 0)
    setCanRedo(redoStack.current.length > 0)
    setVersion((value) => value + 1)
  }, [])

  useEffect(() => {
    lastDocument.current = store.getDocument()
    undoStack.current = []
    redoStack.current = []
    const unsubscribe = store.subscribe((snapshot, event) => {
      if (event.type === 'transaction_applied' && event.transaction !== undefined) {
        if (applying.current) {
          lastDocument.current = snapshot.document
          return
        }
        // 撤销/重做事务自身不进入撤销历史,避免连续反转
        if (event.transaction.reverts !== undefined) {
          lastDocument.current = snapshot.document
          return
        }
        const frame = makeFrame(event.transaction, lastDocument.current, snapshot.document)
        lastDocument.current = snapshot.document
        if (frame !== undefined) {
          const last = undoStack.current.at(-1)
          if (last !== undefined && last.episode === frame.episode) {
            undoStack.current[undoStack.current.length - 1] = mergeFrame(last, frame)
          } else {
            undoStack.current.push(frame)
            if (undoStack.current.length > MAX_HISTORY) undoStack.current.shift()
          }
        }
        redoStack.current = []
        syncFlags()
      } else if (event.type === 'reset') {
        undoStack.current = []
        redoStack.current = []
        lastDocument.current = snapshot.document
        syncFlags()
      }
    })
    return unsubscribe
  }, [store, syncFlags])

  const applyFrame = useCallback(
    (frame: UndoFrame, mode: 'undo' | 'redo'): void => {
      const operations = mode === 'undo' ? frame.inverse : frame.forward
      if (operations.length === 0) return
      const transaction: AttributedTransaction = {
        id: createId(mode),
        origin: 'user',
        actorId,
        episode: `${mode}:${frame.episode}`,
        hlc: localUserHlcClock.next(),
        operations,
        reverts:
          mode === 'undo'
            ? frame.transactionIds
            : [frame.undoTransactionId ?? `undo:${frame.episode}`],
      }
      applying.current = true
      try {
        store.applyTransaction(transaction)
      } finally {
        applying.current = false
      }
      lastDocument.current = store.getDocument()
      if (mode === 'undo') frame.undoTransactionId = transaction.id
    },
    [actorId, store],
  )

  const undo = useCallback(() => {
    const frame = undoStack.current.pop()
    if (frame === undefined) return
    try {
      applyFrame(frame, 'undo')
    } catch {
      undoStack.current.push(frame)
      syncFlags()
      return
    }
    redoStack.current.push(frame)
    if (canvasId !== undefined) {
      emitCanvasObservation({
        type: 'undo',
        canvasId,
        text: '用户撤销了上一次画布操作;请以当前画布上下文为准。',
      })
    }
    syncFlags()
  }, [applyFrame, canvasId, syncFlags])

  const redo = useCallback(() => {
    const frame = redoStack.current.pop()
    if (frame === undefined) return
    try {
      applyFrame(frame, 'redo')
    } catch {
      redoStack.current.push(frame)
      syncFlags()
      return
    }
    undoStack.current.push(frame)
    if (canvasId !== undefined) {
      emitCanvasObservation({
        type: 'redo',
        canvasId,
        text: '用户重做了上一次画布操作;请以当前画布上下文为准。',
      })
    }
    syncFlags()
  }, [applyFrame, canvasId, syncFlags])

  const previewEpisodesRevert = useCallback(
    (targetEpisodes: readonly string[]): EpisodeRevertPreview => {
      const snap = store.getSnapshot()
      return buildEpisodesRevertPlan(snap.transactions, snap.document, targetEpisodes).preview
    },
    [store],
  )

  const previewEpisodeRevert = useCallback(
    (targetEpisode: string): EpisodeRevertPreview => previewEpisodesRevert([targetEpisode]),
    [previewEpisodesRevert],
  )

  const revertEpisodes = useCallback(
    (targetEpisodes: readonly string[]): EpisodeRevertResult => {
      const uniqueEpisodes = [...new Set(targetEpisodes.filter((ep) => ep.trim() !== ''))]
      if (uniqueEpisodes.length === 0) {
        return { ok: false, message: EMPTY_PREVIEW.message }
      }
      const snap = store.getSnapshot()
      const plan = buildEpisodesRevertPlan(snap.transactions, snap.document, uniqueEpisodes)
      if (!plan.preview.canRevert || plan.operations.length === 0) {
        return {
          ok: false,
          message: plan.preview.message ?? '该轮次操作已撤回或不存在有效变更',
        }
      }
      const primaryEpisode = uniqueEpisodes[uniqueEpisodes.length - 1]!
      const episodeSet = new Set(uniqueEpisodes)
      const transaction: AttributedTransaction = {
        id: createId('undo'),
        origin: 'user',
        actorId,
        episode: `undo:${primaryEpisode}`,
        hlc: localUserHlcClock.next(),
        operations: plan.operations,
        reverts: plan.targetTxIds,
      }
      const beforeDoc = store.getDocument()
      applying.current = true
      try {
        store.applyTransaction(transaction)
      } catch (error) {
        return {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        }
      } finally {
        applying.current = false
      }
      const afterDoc = store.getDocument()
      const appliedFrame = makeFrame(transaction, beforeDoc, afterDoc)
      lastDocument.current = afterDoc
      undoStack.current = undoStack.current.filter((frame) => !episodeSet.has(frame.episode))
      // 将本次按轮撤回的逆向帧压入重做记录，支持通过 Toast「恢复」按钮或 Ctrl/Cmd+Shift+Z 一键还原
      if (appliedFrame !== undefined && appliedFrame.inverse.length > 0) {
        redoStack.current.push({
          episode: primaryEpisode,
          transactionIds: [...plan.targetTxIds],
          inverse: [...plan.operations],
          forward: [...appliedFrame.inverse],
          undoTransactionId: transaction.id,
        })
      }
      if (canvasId !== undefined) {
        emitCanvasObservation({
          type: 'undo',
          canvasId,
          text: `用户撤回了轮次 ${uniqueEpisodes.join('、')} 的画布改写;请以当前画布上下文为准。`,
        })
      }
      syncFlags()
      return plan.preview.message === undefined
        ? { ok: true }
        : { ok: true, message: plan.preview.message }
    },
    [actorId, canvasId, store, syncFlags],
  )

  const revertEpisode = useCallback(
    (targetEpisode: string): EpisodeRevertResult => revertEpisodes([targetEpisode]),
    [revertEpisodes],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const redoY =
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'y' &&
        detectKeyboardPlatform() !== 'mac'
      if (!redoY && (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z')) return
      // 页面存在打开的模态弹窗时不处理撤销 / 重做快捷键(只看页面状态,不依赖焦点位置)
      if (hasOpenModal()) return
      const target = event.target as HTMLElement | null
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]'))
        return
      event.preventDefault()
      if (event.shiftKey || redoY) redo()
      else undo()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [redo, undo])

  void version
  return {
    undo,
    redo,
    canUndo,
    canRedo,
    previewEpisodeRevert,
    previewEpisodesRevert,
    revertEpisode,
    revertEpisodes,
    revertedEpisodes,
  }
}
