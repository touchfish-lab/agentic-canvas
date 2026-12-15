import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { App } from '../App'
import { Minimap } from '../ui/Minimap'
import * as snapshots from '../../canvas/renderer/useCanvasSnapshot'
beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
const input = () => document.querySelector<HTMLTextAreaElement>('textarea[data-agent-input]')!
it('输入草稿时不重绘工作台与画布，切换模型保留草稿和图片', async () => {
  vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
  vi.stubEnv('VITE_AGENT_MODEL', 'gpt-4o-mini')
  const spy = vi.spyOn(snapshots, 'useCanvasSnapshot')
  render(<App />)
  const count = spy.mock.calls.length
  fireEvent.change(input(), { target: { value: '订单流程' } })
  expect(spy).toHaveBeenCalledTimes(count)
  const file = new File(['png'], 'shot.png', { type: 'image/png' })
  fireEvent.change(screen.getByTestId('agent-image-input'), { target: { files: [file] } })
  await screen.findByAltText('shot.png')
  const name = /gpt-4o-mini/
  fireEvent.click(screen.getByTestId('model-config-trigger'))
  fireEvent.click(screen.getByRole('option', { name }))
  expect(input()).toHaveValue('订单流程')
  expect(screen.getByAltText('shot.png')).toBeInTheDocument()
})
it('从指令栏切换到抽屉后保留选区', () => {
  render(<App />)
  const original = input()
  fireEvent.change(original, { target: { value: '保留选择内容' } })
  original.focus()
  original.setSelectionRange(2, 4)
  const toggle = screen.getByTestId('toggle-right-workbench-btn')
  fireEvent.pointerDown(toggle)
  toggle.focus()
  fireEvent.click(toggle)
  expect(input()).not.toBe(original)
  expect(input()).toHaveFocus()
  expect([input().selectionStart, input().selectionEnd]).toEqual([2, 4])
})
it('经更多菜单打开全屏对话时跨两次点击保留原选区', () => {
  render(<App />)
  const original = input()
  fireEvent.change(original, { target: { value: '验证跨面板输入' } })
  original.focus()
  original.setSelectionRange(1, 5)
  for (const id of ['canvas-more-btn', 'open-feed-view-menu-item']) {
    const button = screen.getByTestId(id)
    fireEvent.pointerDown(button)
    button.focus()
    fireEvent.click(button)
  }
  expect(input()).not.toBe(original)
  expect(input()).toHaveFocus()
  expect([input().selectionStart, input().selectionEnd]).toEqual([1, 5])
})
it('焦点从抽屉回到指令栏后仍能切换专注模式', () => {
  render(<App />)
  const toggle = screen.getByTestId('toggle-right-workbench-btn')
  fireEvent.click(toggle)
  input().focus()
  fireEvent.pointerDown(toggle)
  fireEvent.click(toggle)
  expect(input()).toHaveFocus()
  fireEvent.keyDown(input(), { ctrlKey: true, shiftKey: true, key: 'F' })
  expect(screen.getByTestId('zen-hud')).toBeInTheDocument()
})
it('小地图以画板外区域为起点投影视口和导航点', () => {
  const pan = vi.fn()
  render(
    <Minimap
      region={{ x: -320, y: -220, width: 1520, height: 1020 }}
      elements={[]}
      drawerWidth={0}
      onPanToCanvasPoint={pan}
      viewport={{
        origin: { x: 220, y: 120 },
        scale: 1,
        visible: { x: 0, y: 0, width: 500, height: 400 },
      }}
    />,
  )
  const svg = screen.getByLabelText('缩略地图，点击或拖动定位')
  expect(svg.querySelector('rect')).toHaveAttribute('x', '10')
  expect(svg.querySelector('rect')).toHaveAttribute('y', '10')
  svg.getBoundingClientRect = () => new DOMRect(0, 0, 152, 102)
  svg.setPointerCapture = vi.fn()
  fireEvent.pointerDown(svg, { button: 0, clientX: 10, clientY: 10, pointerId: 4 })
  expect(pan).toHaveBeenCalledWith({ x: -220, y: -120 }, false)
})
