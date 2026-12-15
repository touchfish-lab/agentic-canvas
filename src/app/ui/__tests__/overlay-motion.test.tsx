import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Button } from '@components/ui/button'
import { FloatingToolbar } from '../FloatingToolbar'
import { SettingsDrawer } from '../SettingsDrawer'
afterEach(cleanup)
it('按钮禁用光标与工具岛右侧提示', async () => {
  render(
    <>
      <Button disabled>动作</Button>
      <FloatingToolbar
        activeTool="select"
        onToolChange={vi.fn()}
        onCreateShape={vi.fn()}
        onCreateText={vi.fn()}
      />
    </>,
  )
  expect(screen.getByText('动作')).toHaveClass(
    'disabled:cursor-not-allowed',
    'active:enabled:scale-[0.98]',
  )
  fireEvent.focus(screen.getByTestId('toolbar-create-star'))
  await waitFor(() =>
    expect(document.querySelector('.overlay-surface')).toHaveAttribute('data-side', 'right'),
  )
})
it('设置面板接管键盘并可退出', () => {
  const close = vi.fn()
  render(
    <SettingsDrawer
      onClose={close}
      modeOptions={[]}
      open
      activeMode="mock"
      modeLabel="Mock"
      runtimeLabel="Mock"
      onClearAllCanvas={vi.fn()}
      canvasCount={1}
      onModeChange={vi.fn()}
    />,
  )
  const panel = screen.getByTestId('settings-drawer')
  fireEvent.keyDown(window, { key: 'Tab' })
  expect(panel.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
})
