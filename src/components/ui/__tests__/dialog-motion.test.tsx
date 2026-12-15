import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

// 记录 motion/mini 的真实调用：jsdom 无 Web Animations，这里只校验播放次数与参数。
const motion = vi.hoisted(() => ({
  calls: [] as { element: Element; keyframes: Record<string, unknown> }[],
  cancels: 0,
}))
vi.mock('motion/mini', () => ({
  animate: (element: Element, keyframes: Record<string, unknown>) => {
    motion.calls.push({ element, keyframes })
    return { cancel: () => (motion.cancels += 1) }
  },
}))

import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '../dialog'

let reduced = false
beforeEach(() => {
  motion.calls.length = 0
  motion.cancels = 0
  reduced = false
  Element.prototype.animate ??= (() => ({})) as unknown as Element['animate']
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes('reduce'),
  })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

function Harness() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  return (
    <>
      <button onClick={() => setOpen((value) => !value)}>切换</button>
      {open && (
        <Dialog open modal={false}>
          {/* 每次渲染都传入新的回调 ref，模拟不稳定 ref 导致的重绑 */}
          <DialogBackdrop data-testid="backdrop" ref={() => {}} />
          <DialogContent ref={() => {}} aria-describedby={undefined}>
            <DialogTitle>命令</DialogTitle>
            <input aria-label="输入" value={text} onChange={(e) => setText(e.target.value)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

it('StrictMode 与 ref 重绑下每次打开仅播放一次入场，卸载后取消', async () => {
  render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  )
  fireEvent.click(screen.getByText('切换'))
  expect(motion.calls.map((call) => Object.keys(call.keyframes).join('+'))).toEqual([
    'opacity',
    'opacity+scale',
  ])

  // 输入触发重渲染，不得重播
  fireEvent.change(screen.getByLabelText('输入'), { target: { value: '主题' } })
  await act(async () => {})
  expect(motion.calls).toHaveLength(2)
  expect(motion.cancels).toBe(0)

  // 关闭后在微任务中取消已脱离文档的入场，重新打开再各播放一次
  fireEvent.click(screen.getByText('切换'))
  await act(async () => {})
  expect(motion.cancels).toBe(2)
  fireEvent.click(screen.getByText('切换'))
  expect(motion.calls).toHaveLength(4)
})

it('减弱动态效果时不调用动画', () => {
  reduced = true
  render(<Harness />)
  fireEvent.click(screen.getByText('切换'))
  expect(screen.getByTestId('backdrop')).toBeInTheDocument()
  expect(motion.calls).toHaveLength(0)
})
