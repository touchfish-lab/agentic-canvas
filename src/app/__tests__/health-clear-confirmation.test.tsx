import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import * as canvas from '../../canvas'
import * as transactions from '../../canvas/interactions/userTransactions'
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

it('先复核候选，删除事务因目标失效被拒时保留选区并提示未删除', () => {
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
  act(() => store.setSelection(['b']))
  // 模拟提交时还附带了一个已失效的目标，由真实 store 拒绝整个事务。
  const build = transactions.buildUserDeleteTransaction
  const makeDelete = vi
    .spyOn(transactions, 'buildUserDeleteTransaction')
    .mockImplementationOnce((ids, episode, actorId) => build([...ids, 'removed'], episode, actorId))
  fireEvent.click(screen.getByTestId('health-issue-clear-confirm-btn'))
  expect(makeDelete.mock.calls[0]?.[0]).toEqual(['b'])
  expect(screen.getByTestId('app-global-toast')).toHaveTextContent('清理失败，本次未删除')
  expect(store.getDocument().elements.b).toEqual(original.elements.b)
  expect(store.getSnapshot().transactions).toHaveLength(0)
  expect(store.getSnapshot().selectedIds).toEqual(['b'])
})

it('协作者把候选图形移入场景后，确认只清理剩余的自由图形', () => {
  const store = canvas.createCanvasStore()
  vi.spyOn(canvas, 'createCanvasStore').mockReturnValueOnce(store)
  render(<App autoSyncProviderSettings={false} />)
  const original = {
    ...createEmptyCanvasDocument(),
    elements: { a: shape('a', 100), b: shape('b', 500) },
  }
  act(() => store.reset(original))
  fireEvent.click(screen.getByTestId('health-capsule-expand'))
  fireEvent.click(screen.getByTestId('health-issue-clear'))
  const confirm = screen.getByTestId('health-issue-clear-confirm-btn')
  const scene = {
    id: 'scene',
    type: 'scene',
    template: 'timeline',
    title: '时间线',
    spec: {},
    position: { x: 50, y: 50 },
    size: { width: 300, height: 200 },
    style: {},
  } as const
  const a = { ...original.elements.a, sceneId: scene.id }
  act(() => {
    store.reset({ ...original, elements: { ...original.elements, scene, a } })
    fireEvent.click(confirm)
  })
  expect(store.getDocument().elements).toEqual({ a, scene })
  expect(screen.getByTestId('app-global-toast')).toHaveTextContent('已删除 1 个空白图形')
})
