import { describe, expect, it, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { LocalStorageNamespaceAdapter } from '../../shared/persistence'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
})

function enterWorkspace(): void {
  fireEvent.click(screen.getByRole('button', { name: '从空白画布开始' }))
}

describe('App 组装冒烟(M1 任务 5.3/6.3/6.4)', () => {
  it('首页主题切换: 极光 / 日落 / 单色应用到工作台', () => {
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: '日落主题' }))
    expect(document.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('sunset')

    fireEvent.click(screen.getByRole('button', { name: '单色主题' }))
    expect(document.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('mono')

    fireEvent.click(screen.getByRole('button', { name: '极光主题' }))
    expect(document.querySelector('.app-shell')?.getAttribute('data-theme')).toBe('aurora')
  })

  it('初始为命令行首页, 不渲染大画布', () => {
    render(<App />)

    expect(screen.getByText('画成一张图')).toBeTruthy()
    expect(screen.getByLabelText('指令输入')).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"]')).toBeNull()
  })

  it('空画布启动: 工具栏与画布渲染, 无恢复提示', () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()

    expect(getByTestId('toolbar-create-text')).toBeTruthy()
    expect(getByText('元素 0')).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"] svg')).not.toBeNull()
    expect(document.querySelector('[data-testid="restore-warning"]')).toBeNull()
  })

  it('工具栏创建文本: 元素出现在画布并写入 localStorage', () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()

    fireEvent.click(getByTestId('toolbar-create-text'))

    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(getByText('元素 1')).toBeTruthy()
    expect(window.localStorage.getItem('ac::canvas::agentic_canvas_doc')).toContain('文本')
  })

  it('双击空白输入文本创建元素, 位置为双击坐标', () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()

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
    enterWorkspace()
    fireEvent.click(first.getByTestId('toolbar-create-text'))
    fireEvent.click(first.getByTestId('toolbar-create-rectangle'))
    expect(first.getByText('元素 2')).toBeTruthy()
    first.unmount()

    // 模拟页面刷新: 全新 App 实例从同一 localStorage 启动
    const second = render(<App />)
    enterWorkspace()
    expect(second.getByText('元素 2')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(2)
    expect(second.queryByTestId('restore-warning')).toBeNull()
  })

  it('存储数据损坏时空画布兜底并显示提示', () => {
    const adapter = new LocalStorageNamespaceAdapter(window.localStorage)
    adapter.setItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()

    expect(getByTestId('restore-warning')).toBeTruthy()
    expect(getByText('元素 0')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('空画布模板: 点击流程图模板写入一组示例元素', () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(screen.getByTestId('template-flow'))

    expect(screen.getByText('元素 6')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    expect(screen.queryByTestId('template-flow')).toBeNull()
  })

  it('对话流可打开完整画布, 切换视图不会重复执行 Agent', async () => {
    render(<App />)

    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(await screen.findByText('已创建 6 个元素')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)

    fireEvent.click(document.querySelector('.view-toggle') as HTMLElement)
    expect(await screen.findByRole('button', { name: '返回对话' })).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    expect(screen.getByText('元素 6')).toBeTruthy()
  })

  it('Mock 指令经真实 registry 创建元素, 面板显示成功记录(#27)', async () => {
    render(<App />)

    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '创建演示元素' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    // 面板执行记录出现成功摘要(说明 registry.execute 真实执行了 create_elements)
    expect(await screen.findByText('已创建 6 个元素')).toBeTruthy()
    expect(screen.queryByText(/unknown_tool/)).toBeNull()

    // 画布出现文本 + 图形 + 连线三个元素, 与面板共用同一个 store
    await waitFor(() => {
      expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })
    expect(screen.getByText('元素 6')).toBeTruthy()
  })
})
