// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useIdle } from '../useIdle'

function IdleProbe({
  ms = 2500,
  activitySignal = 0,
  paused = false,
}: {
  readonly ms?: number
  readonly activitySignal?: number
  readonly paused?: boolean
}) {
  const idle = useIdle(ms, {
    activitySignal,
    paused,
    ignoreSelector: '[data-testid="idle-ignore-target"]',
  })
  return (
    <div data-testid="idle-probe" data-idle={idle ? 'true' : 'false'}>
      <button type="button" data-testid="idle-ignore-target">
        ignore
      </button>
    </div>
  )
}

describe('useIdle 空闲检测 hook（#196）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('停手满 2500ms 才变为 idle；pointerdown / 拖拽移动 / keydown / 文档变化均重置计时，普通悬停不重置', () => {
    const { rerender } = render(<IdleProbe />)
    const probe = () => screen.getByTestId('idle-probe')

    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(2499)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')

    // 1. pointerdown 打断空闲并重新计时
    act(() => {
      fireEvent.pointerDown(window)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')

    // 2. 拖拽移动（buttons > 0）会重置计时
    act(() => {
      fireEvent.pointerMove(window, { buttons: 1 })
    })
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')

    // 3. 普通悬停移动（buttons === 0）不打断也不重置计时
    act(() => {
      fireEvent.pointerMove(window, { buttons: 0 })
      vi.advanceTimersByTime(500)
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')

    // 4. keydown 打断空闲
    act(() => {
      fireEvent.keyDown(window, { key: 'a' })
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(2500)
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')

    // 5. activitySignal 变化立即复位并重新计时 2500ms
    rerender(<IdleProbe activitySignal={1} />)
    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(2499)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')

    // 6. paused=true 暂停并强制返回 false；恢复后重新等待完整空闲周期
    rerender(<IdleProbe activitySignal={1} paused />)
    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(probe()).toHaveAttribute('data-idle', 'false')

    rerender(<IdleProbe activitySignal={1} paused={false} />)
    expect(probe()).toHaveAttribute('data-idle', 'false')
    act(() => {
      vi.advanceTimersByTime(2500)
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')

    // 7. 命中 ignoreSelector 的事件目标不复位空闲态，保证浮层自身 click 不被 pointerdown 抢先卸载
    const ignored = screen.getByTestId('idle-ignore-target')
    act(() => {
      fireEvent.pointerDown(ignored)
      fireEvent.keyDown(ignored, { key: 'Enter' })
    })
    expect(probe()).toHaveAttribute('data-idle', 'true')
  })

  it('Tab / Shift+Tab 不重置空闲态，键盘用户才能把焦点移入胶囊按钮', () => {
    render(<IdleProbe />)
    act(() => {
      vi.advanceTimersByTime(2500)
    })
    expect(screen.getByTestId('idle-probe')).toHaveAttribute('data-idle', 'true')

    act(() => {
      fireEvent.keyDown(window, { key: 'Tab' })
      fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
    })
    expect(screen.getByTestId('idle-probe')).toHaveAttribute('data-idle', 'true')

    // 其它按键仍然是活动信号
    act(() => {
      fireEvent.keyDown(window, { key: 'a' })
    })
    expect(screen.getByTestId('idle-probe')).toHaveAttribute('data-idle', 'false')
  })
})
