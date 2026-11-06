/** 画布撤销/重做:记录事务前后的文档快照,保留最近 50 步。 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CanvasDocument } from '../shared/element'
import type { CanvasStore } from '../shared/store'
import { emitCanvasObservation } from '../canvas/events'

const MAX_HISTORY = 50

export interface CanvasUndoControls {
  readonly undo: () => void
  readonly redo: () => void
  readonly canUndo: boolean
  readonly canRedo: boolean
}

export function useCanvasUndo(store: CanvasStore, canvasId?: string): CanvasUndoControls {
  const undoStack = useRef<CanvasDocument[]>([])
  const redoStack = useRef<CanvasDocument[]>([])
  const lastDocument = useRef(store.getDocument())
  const restoring = useRef(false)
  const [version, setVersion] = useState(0)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  useEffect(() => {
    lastDocument.current = store.getDocument()
    undoStack.current = []
    redoStack.current = []
    const unsubscribe = store.subscribe((snapshot, event) => {
      if (restoring.current) return
      if (event.type === 'transaction_applied') {
        undoStack.current.push(lastDocument.current)
        if (undoStack.current.length > MAX_HISTORY) undoStack.current.shift()
        redoStack.current = []
        lastDocument.current = snapshot.document
        setCanUndo(undoStack.current.length > 0)
        setCanRedo(false)
        setVersion((value) => value + 1)
      } else if (event.type === 'reset') {
        undoStack.current = []
        redoStack.current = []
        lastDocument.current = snapshot.document
        setCanUndo(false)
        setCanRedo(false)
        setVersion((value) => value + 1)
      }
    })
    return unsubscribe
  }, [store])

  const undo = useCallback(() => {
    const previous = undoStack.current.pop()
    if (previous === undefined) return
    redoStack.current.push(lastDocument.current)
    restoring.current = true
    try {
      store.reset(previous, { keepTransactions: true })
    } finally {
      restoring.current = false
    }
    lastDocument.current = previous
    if (canvasId !== undefined) {
      emitCanvasObservation({
        type: 'undo',
        canvasId,
        text: '用户撤销了上一次画布操作;请以当前画布上下文为准。',
      })
    }
    setCanUndo(undoStack.current.length > 0)
    setCanRedo(redoStack.current.length > 0)
    setVersion((value) => value + 1)
  }, [store, canvasId])

  const redo = useCallback(() => {
    const next = redoStack.current.pop()
    if (next === undefined) return
    undoStack.current.push(lastDocument.current)
    restoring.current = true
    try {
      store.reset(next, { keepTransactions: true })
    } finally {
      restoring.current = false
    }
    lastDocument.current = next
    if (canvasId !== undefined) {
      emitCanvasObservation({
        type: 'redo',
        canvasId,
        text: '用户重做了上一次画布操作;请以当前画布上下文为准。',
      })
    }
    setCanUndo(undoStack.current.length > 0)
    setCanRedo(redoStack.current.length > 0)
    setVersion((value) => value + 1)
  }, [store, canvasId])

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

  // version 仅用于触发订阅后的按钮状态重渲染
  void version
  return { undo, redo, canUndo, canRedo }
}
