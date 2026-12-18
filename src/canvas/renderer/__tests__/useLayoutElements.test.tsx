import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { buildConnectorElement, buildShapeElement } from '../../interactions/userTransactions'
import { connectorFontReady } from '../../layout/connectorGeometry'
import { useLayoutElements } from '../useLayoutElements'

const initialFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
afterEach(() => {
  cleanup()
  if (initialFonts) Object.defineProperty(document, 'fonts', initialFonts)
  else Reflect.deleteProperty(document, 'fonts')
})

it.each(['loaded', 'error'])('连线字体结束加载后使用最终字形重测，状态 %s', (status) => {
  const face = {
    family: "'Noto Sans SC'",
    weight: '500',
    status: 'unloaded',
    load: vi.fn(async () => {
      face.status = 'loading'
    }),
  }
  const fonts = Object.assign(new EventTarget(), {
    [Symbol.iterator]: () => [face][Symbol.iterator](),
    has: (item: unknown) => item === face,
    check: () => true,
  })
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })

  const a = buildShapeElement({ x: 0, y: 0 }, 'rectangle', '开始')
  const b = buildShapeElement({ x: 400, y: 0 }, 'rectangle', '结束')
  const line = buildConnectorElement(a, b, 'right', 'left', '通过')
  const nodes = { [a.id]: a, [b.id]: b }
  const elements = { ...nodes, [line.id]: line }
  const { result, rerender } = renderHook(
    (hasLabel) => useLayoutElements(hasLabel ? elements : nodes),
    {
      initialProps: false,
    },
  )
  expect(face.load).not.toHaveBeenCalled()
  rerender(true)
  expect(face.load).toHaveBeenCalledOnce()
  expect(connectorFontReady()).toBe(false)
  expect(result.current).not.toBe(elements)
  act(() => {
    face.status = status
    fonts.dispatchEvent(new Event(status === 'loaded' ? 'loadingdone' : 'loadingerror'))
  })
  expect(connectorFontReady()).toBe(true)
  expect(result.current).toBe(elements)
})
