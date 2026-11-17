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

export interface CanvasUndoControls {
  readonly undo: () => void
  readonly redo: () => void
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly revertEpisode: (episode: string) => EpisodeRevertResult
  readonly revertedEpisodes: ReadonlySet<string>
}

function sameElement(left: CanvasElement | undefined, right: CanvasElement | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return JSON.stringify(left) === JSON.stringify(right)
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
      updates.push({ kind: 'update', elementId: id, patch: beforeElement })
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

/**
 * 通过事务流重演构造指定 episode 的安全逆向操作列表。
 * 不仅覆盖本地历史队列操作,也覆盖刷新后从会话恢复的历史事务。
 */
function buildEpisodeRevertPlan(
  transactions: readonly AttributedTransaction[],
  liveDocument: CanvasDocument,
  targetEpisode: string,
): {
  readonly targetTxIds: readonly string[]
  readonly operations: readonly CanvasOperation[]
} | null {
  const active = resolveActiveTransactions(transactions)
  const targetTxs = active.filter((tx) => tx.episode === targetEpisode)
  if (targetTxs.length === 0) return null
  const targetTxSet = new Set(targetTxs.map((tx) => tx.id))

  const sim: Record<string, CanvasElement> = {}
  const preEpisode = new Map<string, CanvasElement | undefined>()

  const capturePre = (id: string) => {
    if (!preEpisode.has(id)) {
      preEpisode.set(id, sim[id])
    }
  }

  for (const tx of transactions) {
    const isTarget = targetTxSet.has(tx.id)
    for (const op of tx.operations) {
      if (op.kind === 'create') {
        const element = op.element as CanvasElement
        if (typeof element?.id !== 'string') continue
        if (isTarget) capturePre(element.id)
        sim[element.id] = element
      } else if (op.kind === 'update') {
        if (isTarget) capturePre(op.elementId)
        const existing = sim[op.elementId]
        if (existing !== undefined) {
          sim[op.elementId] = {
            ...existing,
            ...(op.patch as Partial<CanvasElement>),
          } as CanvasElement
        }
      } else if (op.kind === 'delete') {
        const removed = sim[op.elementId]
        if (isTarget) capturePre(op.elementId)
        delete sim[op.elementId]
        if (removed?.type === 'scene') {
          for (const [key, elem] of Object.entries(sim)) {
            if (elem.sceneId === op.elementId) {
              if (isTarget) capturePre(key)
              delete sim[key]
            }
          }
        }
        for (const [key, elem] of Object.entries(sim)) {
          if (
            elem.type === 'connector' &&
            (elem.fromId === op.elementId || elem.toId === op.elementId)
          ) {
            if (isTarget) capturePre(key)
            delete sim[key]
          }
        }
      }
    }
  }

  const createNodes: CanvasOperation[] = []
  const createConnectors: CanvasOperation[] = []
  const updates: CanvasOperation[] = []
  const deleteIds = new Set<string>()
  const restoredIds = new Set<string>()

  for (const [id, pre] of preEpisode.entries()) {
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
      updates.push({ kind: 'update', elementId: id, patch: pre })
    }
  }

  // 清理依赖待删节点的连线,保障结构不变量
  for (const elem of Object.values(liveDocument.elements)) {
    if (elem.type === 'connector' && (deleteIds.has(elem.fromId) || deleteIds.has(elem.toId))) {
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
  if (operations.length === 0) return null
  return { targetTxIds: targetTxs.map((tx) => tx.id), operations }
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

  const revertEpisode = useCallback(
    (targetEpisode: string): EpisodeRevertResult => {
      const snap = store.getSnapshot()
      const plan = buildEpisodeRevertPlan(snap.transactions, snap.document, targetEpisode)
      if (plan === null) {
        return { ok: false, message: '该轮次操作已撤回或不存在有效变更' }
      }
      const transaction: AttributedTransaction = {
        id: createId('undo'),
        origin: 'user',
        actorId,
        episode: `undo:${targetEpisode}`,
        hlc: localUserHlcClock.next(),
        operations: plan.operations,
        reverts: plan.targetTxIds,
      }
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
      lastDocument.current = store.getDocument()
      undoStack.current = undoStack.current.filter((frame) => frame.episode !== targetEpisode)
      if (canvasId !== undefined) {
        emitCanvasObservation({
          type: 'undo',
          canvasId,
          text: `用户撤回了轮次 ${targetEpisode} 的画布改写;请以当前画布上下文为准。`,
        })
      }
      syncFlags()
      return { ok: true }
    },
    [actorId, canvasId, store, syncFlags],
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [redo, undo])

  void version
  return { undo, redo, canUndo, canRedo, revertEpisode, revertedEpisodes }
}
