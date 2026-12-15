import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

// jsdom 无 Web Animations：记录 motion/mini 调用，并以可控 promise 模拟动画结束。
const motion = vi.hoisted(() => ({
  calls: [] as { element: Element; options: { delay?: number; duration?: number } }[],
  cancels: 0,
}))
vi.mock('motion/mini', () => ({
  animate: (element: Element, _keyframes: unknown, options: { delay?: number }) => {
    motion.calls.push({ element, options })
    return { cancel: () => (motion.cancels += 1), then: () => new Promise(() => {}) }
  },
}))

import { MAX_CREATION_TRACES, enterGhostNode, useCreationTrace } from '../flowMotion'

beforeEach(() => {
  motion.calls.length = 0
  motion.cancels = 0
  Element.prototype.animate ??= (() => ({})) as unknown as Element['animate']
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

function Canvas({ ids, lines, glow }: { ids: string[]; lines: number; glow: boolean }) {
  const traceRef = useCreationTrace(ids)
  return (
    <svg data-testid="svg">
      {Array.from({ length: lines }, (_, index) => (
        <g key={index} data-element-id={`c${index}`}>
          <path data-role="connector-line" d={`M0 ${index} L10 ${index}`} />
        </g>
      ))}
      {glow && <g ref={traceRef} data-role="creation-traces" />}
    </svg>
  )
}

it('回执描亮最多 48 条，错峰总时长不超过 1.2 秒，StrictMode 不重播', () => {
  const ids = Array.from({ length: 60 }, (_, index) => `c${index}`)
  const { container } = render(
    <StrictMode>
      <Canvas ids={ids} lines={60} glow />
    </StrictMode>,
  )
  expect(motion.calls).toHaveLength(MAX_CREATION_TRACES)
  const traces = container.querySelectorAll('[data-role="creation-traces"] path')
  expect(traces).toHaveLength(MAX_CREATION_TRACES)
  const maxEnd = Math.max(
    ...motion.calls.map((call) => (call.options.delay ?? 0) + (call.options.duration ?? 0)),
  )
  expect(maxEnd).toBeLessThanOrEqual(1.2)
})

it('按下指针即清除描亮，回执层卸载后无残留', async () => {
  const ids = ['c0', 'c1', 'missing']
  function Toggle() {
    const [glow, setGlow] = useState(true)
    return (
      <>
        <button onClick={() => setGlow(false)}>关闭</button>
        <Canvas ids={ids} lines={3} glow={glow} />
      </>
    )
  }
  const { container, getByTestId, getByText, rerender } = render(<Toggle />)
  // 只描亮本次新建且存在的连线
  expect(container.querySelectorAll('[data-role="creation-traces"] path')).toHaveLength(2)
  fireEvent.pointerDown(getByTestId('svg'))
  expect(container.querySelectorAll('[data-role="creation-traces"] path')).toHaveLength(0)
  expect(motion.cancels).toBe(2)

  rerender(<Toggle />)
  fireEvent.click(getByText('关闭'))
  await act(async () => {})
  expect(container.querySelector('[data-role="creation-traces"]')).toBeNull()
  expect(motion.calls).toHaveLength(2)
})

it('虚影节点在 StrictMode 与重渲染下只入场一次，卸载后取消', async () => {
  function Ghost({ show, label }: { show: boolean; label: string }) {
    return <svg>{show && <g ref={enterGhostNode}>{label}</g>}</svg>
  }
  const { rerender } = render(
    <StrictMode>
      <Ghost show label="a" />
    </StrictMode>,
  )
  rerender(
    <StrictMode>
      <Ghost show label="b" />
    </StrictMode>,
  )
  expect(motion.calls).toHaveLength(1)
  rerender(
    <StrictMode>
      <Ghost show={false} label="b" />
    </StrictMode>,
  )
  await act(async () => {})
  expect(motion.cancels).toBe(1)
})

it('减弱动态效果时不创建描亮路径', () => {
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia
  const { container } = render(<Canvas ids={['c0']} lines={1} glow />)
  expect(container.querySelectorAll('[data-role="creation-traces"] path')).toHaveLength(0)
  expect(motion.calls).toHaveLength(0)
})
