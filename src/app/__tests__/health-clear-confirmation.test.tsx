import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as canvas from '../../canvas'
import { createEmptyCanvasDocument, type ShapeElement } from '../../shared/element'
import { App } from '../App'

// 固定空闲窗口，在同一轮点击事件内模拟协作变更早于 React 重新渲染到达。
vi.mock('../ui/useIdle', () => ({ useIdle: () => true }))

function shape(id: string, x: number, text = ''): ShapeElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    text,
    position: { x, y: 100 },
    size: { width: 100, height: 80 },
    style: {},
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

it.each([
  { keepBlank: true, feedback: '已删除 1 个空白图形' },
  { keepBlank: false, feedback: '空白图形已变化，本次未删除' },
])('确认前协作修改后按实际结果反馈：$feedback', ({ keepBlank, feedback }) => {
  const store = canvas.createCanvasStore()
  vi.spyOn(canvas, 'createCanvasStore').mockReturnValueOnce(store)
  render(<App autoSyncProviderSettings={false} />)
  const original = {
    ...createEmptyCanvasDocument(),
    elements: { a: shape('a', 100), b: shape('b', 300), c: shape('c', 500) },
  }
  act(() => store.reset(original))
  fireEvent.click(screen.getByTestId('health-capsule-expand'))
  fireEvent.click(screen.getByTestId('health-issue-clear'))
  expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('删除 3 个')
  const confirm = screen.getByTestId('health-issue-clear-confirm-btn')
  const current = {
    a: shape('a', 100, '已补写'),
    b: shape('b', 300, keepBlank ? '  ' : '已定稿'),
    d: shape('d', 700),
  }
  act(() => {
    store.reset({ ...original, elements: current })
    fireEvent.click(confirm)
  })
  expect(screen.getByTestId('app-global-toast')).toHaveTextContent(feedback)
  expect(store.getDocument().elements).toEqual(keepBlank ? { a: current.a, d: current.d } : current)
  expect(store.getSnapshot().transactions).toHaveLength(keepBlank ? 1 : 0)
})

it('打开确认区前先复核候选，事务未实际删除时不报告成功', () => {
  const store = canvas.createCanvasStore()
  vi.spyOn(canvas, 'createCanvasStore').mockReturnValueOnce(store)
  render(<App autoSyncProviderSettings={false} />)
  const original = {
    ...createEmptyCanvasDocument(),
    elements: { a: shape('a', 100), b: shape('b', 300) },
  }
  act(() => store.reset(original))
  fireEvent.click(screen.getByTestId('health-capsule-expand'))
  const clear = screen.getByTestId('health-issue-clear')
  act(() => {
    store.reset({ ...original, elements: { a: shape('a', 100, '已补写'), b: original.elements.b } })
    fireEvent.click(clear)
  })
  expect(screen.getByTestId('health-issue-clear-confirm')).toHaveTextContent('删除 1 个')
  const apply = vi.spyOn(store, 'applyTransaction').mockReturnValueOnce({
    transactionId: 'unchanged',
    affectedIds: [],
  })
  fireEvent.click(screen.getByTestId('health-issue-clear-confirm-btn'))
  expect(apply).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('app-global-toast')).toHaveTextContent('本次未删除')
  expect(store.getDocument().elements.b).toEqual(original.elements.b)
})
