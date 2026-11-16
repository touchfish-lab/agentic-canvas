/**
 * 画布撤销/重做:以事务为粒度生成逆向/重放事务,而不是 reset 文档。
 *
 * 规格依据:canvas-store「撤销语义」要求撤销本身作为一条广播事务提交。
 * 这里用事务前后文档差异生成逆向 patch;同一 episode 的多条事务合并为一次撤销。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CanvasDocument, CanvasElement } from '../shared/element'
import type { AttributedTransaction, CanvasOperation } from '../shared/transaction'
import { LOCAL_USER_ACTOR_ID, localUserHlcClock } from '../canvas/interactions/userTransactions'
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

export interface CanvasUndoControls {
  readonly undo: () => void
  readonly redo: () => void
  readonly canUndo: boolean
  readonly canRedo: boolean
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
        // 撤销/重做事务自身不进入撤销栈,避免 undo of undo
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
  return { undo, redo, canUndo, canRedo }
}
