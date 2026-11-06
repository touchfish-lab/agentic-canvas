/**
 * 画布撤销/重做(M2):50 步快照栈、keepTransactions 语义与键位守卫。
 *
 * 这些是唯一会大量调用 store.reset 的路径,而 reset 的 keepTransactions 是
 * M2 新增行为 —— 撤销不能顺带抹掉 Agent 上下文依赖的事务历史。
 */

import { describe, expect, it, afterEach } from 'vitest'
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { useCanvasUndo } from '../useCanvasUndo'
import { onCanvasObservation, type CanvasObservation } from '../../canvas/events'
import { createCanvasStore } from '../../canvas/store'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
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
  it('撤销后文档回到事务前,且 transactions 被保留(keepTransactions)', () => {
    const { store, view, create } = setup()
    create('第一个')

    const txCountAfterCreate = store.getSnapshot().transactions.length
    expect(txCountAfterCreate).toBeGreaterThan(0)
    expect(Object.keys(store.getDocument().elements)).toHaveLength(1)

    act(() => view.result.current.undo())

    expect(store.getDocument().elements).toEqual({})
    // 关键:事务历史不能被撤销抹掉,否则 Agent 上下文会丢掉这段记录
    expect(store.getSnapshot().transactions).toHaveLength(txCountAfterCreate)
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
