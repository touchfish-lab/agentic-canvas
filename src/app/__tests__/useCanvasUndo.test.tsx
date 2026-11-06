/**
 * 画布撤销/重做(M2):以事务为粒度生成逆向/重放事务,而不是 reset 文档。
 */

import { describe, expect, it, afterEach } from 'vitest'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { useCanvasUndo } from '../useCanvasUndo'
import { onCanvasObservation, type CanvasObservation } from '../../canvas/events'
import { createCanvasStore } from '../../canvas/store'
import type { CanvasElement } from '../../shared/element'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'

afterEach(cleanup)

function setup() {
  const store = createCanvasStore()
  const view = renderHook(() => useCanvasUndo(store))
  const create = (text: string) =>
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([buildTextElement({ x: 0, y: 0 }, text)]))
    })
  return { store, view, create }
}

describe('useCanvasUndo(M2)', () => {
  it('撤销提交一条逆向事务,而不是 reset 文档', () => {
    const { store, view, create } = setup()
    create('第一个')

    const transactionsBeforeUndo = store.getSnapshot().transactions
    expect(transactionsBeforeUndo).toHaveLength(1)
    const target = transactionsBeforeUndo[0]!
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    act(() => view.result.current.undo())

    expect(store.getDocument().elements).toEqual({})
    const transactionsAfterUndo = store.getSnapshot().transactions
    expect(transactionsAfterUndo).toHaveLength(2)
    const undoTransaction = transactionsAfterUndo[1]!
    expect(undoTransaction.origin).toBe('user')
    expect(undoTransaction.reverts).toEqual([target.id])
    expect(undoTransaction.operations).toHaveLength(1)
    expect(undoTransaction.operations[0]?.kind).toBe('delete')
    // 原事务仍然保留,供审计/协同使用
    expect(transactionsAfterUndo[0]?.id).toBe(target.id)
  })

  it('撤销更新后重做恢复更新值', () => {
    const { store, view } = setup()
    const text = buildTextElement({ x: 0, y: 0 }, '移动')
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text], 'ep-create-u'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: text.id, patch: { position: { x: 80, y: 60 } } }],
          'ep-update-u',
        ),
      )
    })

    act(() => view.result.current.undo())
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 0, y: 0 })
    act(() => view.result.current.redo())
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 80, y: 60 })
  })

  it('撤销删除时按依赖顺序恢复节点和级联连线', () => {
    const store = createCanvasStore()
    const view = renderHook(() => useCanvasUndo(store))
    const text = buildTextElement({ x: 10, y: 10 }, '节点')
    const shape = buildShapeElement({ x: 200, y: 10 }, 'rectangle', '目标')
    const connector: CanvasElement = {
      id: 'conn-undo',
      type: 'connector',
      position: { x: 0, y: 0 },
      size: { width: 0, height: 0 },
      text: '',
      style: {},
      fromId: text.id,
      toId: shape.id,
    }
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text, shape, connector], 'ep-create'))
      store.applyTransaction(buildUserDeleteTransaction([text.id], 'ep-delete'))
    })
    expect(store.getDocument().elements[connector.id]).toBeUndefined()

    act(() => view.result.current.undo())
    expect(store.getDocument().elements[text.id]).toBeDefined()
    expect(store.getDocument().elements[connector.id]).toBeDefined()

    act(() => view.result.current.redo())
    expect(store.getDocument().elements[text.id]).toBeUndefined()
    expect(store.getDocument().elements[connector.id]).toBeUndefined()
  })

  it('同一 episode 的多条事务合并为一次撤销', () => {
    const { store, view } = setup()
    const text = buildTextElement({ x: 0, y: 0 }, '分组撤销')
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([text], 'ep-agent-turn'))
      store.applyTransaction(
        buildUserUpdateTransaction(
          [{ elementId: text.id, patch: { position: { x: 120, y: 80 } } }],
          'ep-agent-turn',
        ),
      )
    })
    expect(store.getDocument().elements[text.id]?.position).toEqual({ x: 120, y: 80 })

    act(() => view.result.current.undo())

    expect(store.getDocument().elements[text.id]).toBeUndefined()
    expect(view.result.current.canUndo).toBe(false)
    expect(store.getSnapshot().transactions).toHaveLength(3)
  })

  it('撤销/重做发出画布观察事件, 供 AgentSession 记录', () => {
    const store = createCanvasStore()
    const observations: CanvasObservation[] = []
    const off = onCanvasObservation((observation) => observations.push(observation))
    const view = renderHook(() => useCanvasUndo(store, 'canvas-observation-test'))
    act(() => {
      store.applyTransaction(buildUserCreateTransaction([buildTextElement({ x: 0, y: 0 }, '撤销')]))
    })
    act(() => view.result.current.undo())
    act(() => view.result.current.redo())
    off()

    expect(observations.map((observation) => observation.type)).toEqual(['undo', 'redo'])
    expect(observations[0]?.canvasId).toBe('canvas-observation-test')
  })

  it('撤销后重做回到事务后状态', () => {
    const { store, view, create } = setup()
    create('可重做')
    const idsAfterCreate = Object.keys(store.getDocument().elements)

    act(() => view.result.current.undo())
    expect(store.getDocument().elements).toEqual({})
    expect(view.result.current.canRedo).toBe(true)

    act(() => view.result.current.redo())
    expect(Object.keys(store.getDocument().elements)).toEqual(idsAfterCreate)
  })

  it('新事务会清空重做栈', () => {
    const { view, create } = setup()
    create('A')
    act(() => view.result.current.undo())
    expect(view.result.current.canRedo).toBe(true)

    create('B')
    expect(view.result.current.canRedo).toBe(false)
  })

  it('空栈时 undo/redo 是安全的空操作', () => {
    const { store, view } = setup()
    const before = store.getDocument()
    act(() => view.result.current.undo())
    act(() => view.result.current.redo())
    expect(store.getDocument()).toBe(before)
    expect(view.result.current.canUndo).toBe(false)
  })

  it('栈上限 50:最旧的一步被丢弃', () => {
    const { store, view } = setup()
    // 连做 55 次,撤销 50 次后仍应剩 5 个元素(最早的 5 步已不可撤销)
    for (let i = 0; i < 55; i += 1) {
      act(() => {
        store.applyTransaction(
          buildUserCreateTransaction([
            buildShapeElement({ x: i * 10, y: 0 }, 'rectangle', `s${i}`),
          ]),
        )
      })
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(55)

    for (let i = 0; i < 60; i += 1) {
      act(() => view.result.current.undo())
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(5)
    expect(view.result.current.canUndo).toBe(false)
  })

  it('输入框聚焦时 Ctrl+Z 不触发画布撤销', () => {
    const { store, view, create } = setup()
    create('保留')
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    fireEvent.keyDown(input, { key: 'z', ctrlKey: true })

    // 文本编辑器的撤销没有被画布抢走
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)
    expect(view.result.current.canUndo).toBe(true)
    input.remove()
  })

  it('外部 reset(如切换画布)清空撤销/重做栈', () => {
    const { store, view, create } = setup()
    create('切换前')
    expect(view.result.current.canUndo).toBe(true)

    // 切换画布走的是不带 keepTransactions 的 reset
    act(() => store.reset())
    expect(view.result.current.canUndo).toBe(false)
    expect(view.result.current.canRedo).toBe(false)
  })
})
