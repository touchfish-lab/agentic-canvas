// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from '../App'

afterEach(cleanup)

it('双击隐藏操作点，退出后恢复；已有内容的画布静置三秒自动报告空白数量', async () => {
  window.localStorage.clear()
  const { container } = render(<App autoSyncProviderSettings={false} />)
  const create = await screen.findByTestId('toolbar-create-rectangle')
  fireEvent.doubleClick(create)
  const card = container.querySelector('[data-element-id]')!
  const controls = () =>
    container.querySelectorAll('[data-role="resize-handle"], [data-role="connection-port"]')
  expect(controls()).toHaveLength(8)
  for (const key of ['Escape', 'Enter']) {
    fireEvent.doubleClick(card)
    const editor = screen.getByTestId('inline-text-editor')
    expect(editor.closest('[data-editing-element]')).not.toBeNull()
    expect(controls()).toHaveLength(0)
    expect(container.querySelector('[data-role="selection-overlay"]')).toBeNull()
    fireEvent.change(editor, { target: { value: '已有内容' } })
    fireEvent.keyDown(editor, { key })
    expect(controls()).toHaveLength(8)
    expect(container.querySelector('[data-editing-element]')).toBeNull()
  }
  for (const count of [1, 2]) {
    fireEvent.doubleClick(create)
    expect(screen.queryByTestId('health-capsule')).toBeNull()
    const capsule = await screen.findByText(`空白 ${count}`, { exact: false }, { timeout: 4000 })
    expect(capsule.closest('[data-testid="health-capsule"]')).not.toBeNull()
  }
}, 15_000)
