import { describe, expect, it, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { App } from '../App'
import { LocalStorageNamespaceAdapter } from '../../shared/persistence'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

describe('App 组装冒烟(M1 任务 5.3/6.3/6.4)', () => {
  it('空画布启动: 工具栏与画布渲染, 无恢复提示', () => {
    const { getByTestId, getByText } = render(<App />)

    expect(getByTestId('toolbar-create-text')).toBeTruthy()
    expect(getByText('元素 0')).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"] svg')).not.toBeNull()
    expect(document.querySelector('[data-testid="restore-warning"]')).toBeNull()
  })

  it('工具栏创建文本: 元素出现在画布并写入 localStorage', () => {
    const { getByTestId, getByText } = render(<App />)

    fireEvent.click(getByTestId('toolbar-create-text'))

    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(getByText('元素 1')).toBeTruthy()
    expect(window.localStorage.getItem('ac::canvas::agentic_canvas_doc')).toContain('文本')
  })

  it('双击空白输入文本创建元素, 位置为双击坐标', () => {
    const { getByTestId } = render(<App />)

    const background = document.querySelector('[data-role="canvas-background"]') as Element
    fireEvent.dblClick(background, { clientX: 260, clientY: 180 })

    const input = getByTestId('inline-text-editor') as HTMLInputElement
    fireEvent.change(input, { target: { value: '双击创建的文本' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    const group = document.querySelector('[data-element-id]')
    expect(group).not.toBeNull()
    const foreignObject = group?.querySelector('foreignObject')
    expect(foreignObject?.getAttribute('x')).toBe('260')
    expect(foreignObject?.getAttribute('y')).toBe('180')
    expect(foreignObject?.querySelector('div')?.textContent).toBe('双击创建的文本')
  })

  it('重新挂载(模拟刷新)后画布从 localStorage 恢复', () => {
    const first = render(<App />)
    fireEvent.click(first.getByTestId('toolbar-create-text'))
    fireEvent.click(first.getByTestId('toolbar-create-rectangle'))
    expect(first.getByText('元素 2')).toBeTruthy()
    first.unmount()

    // 模拟页面刷新: 全新 App 实例从同一 localStorage 启动
    const second = render(<App />)
    expect(second.getByText('元素 2')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(2)
    expect(second.queryByTestId('restore-warning')).toBeNull()
  })

  it('存储数据损坏时空画布兜底并显示提示', () => {
    const adapter = new LocalStorageNamespaceAdapter(window.localStorage)
    adapter.setRawItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const { getByTestId, getByText } = render(<App />)

    expect(getByTestId('restore-warning')).toBeTruthy()
    expect(getByText('元素 0')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('直接向最终键写入损坏文本后刷新, 恢复提示出现且画布为空 (issue #22 真实损坏路径)', () => {
    // 绕过适配器, 模拟浏览器中数据被写坏的实际情况
    window.localStorage.setItem('ac::canvas::agentic_canvas_doc', '{ corrupt-data ')

    const { getByTestId, getByText } = render(<App />)

    expect(getByTestId('restore-warning')).toBeTruthy()
    expect(getByText('元素 0')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })
})
