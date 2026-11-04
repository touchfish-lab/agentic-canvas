import { StrictMode } from 'react'
import { describe, expect, it, afterEach, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  it('初始为命令行首页, 不渲染大画布', () => {
    render(<App />)

    expect(screen.getByText('画成一张图')).toBeTruthy()
    expect(screen.getByLabelText('指令输入')).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"]')).toBeNull()
  })

  it('首页 Agent 入口打开对话流界面, 不创建新画布', () => {
    render(<App />)

    fireEvent.click(document.querySelectorAll('.nav-item')[1] as HTMLElement)

    expect(screen.getByText('Today')).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"]')).toBeNull()
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(false)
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

    // 模拟页面刷新: 有恢复内容时直接进入编辑器, 不再先落回首页
    const second = render(<App />)
    expect(second.getByText('元素 2')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(2)
    expect(second.queryByTestId('restore-warning')).toBeNull()
  })

  it('新建画布清空画布并进入空白编辑器', async () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()
    fireEvent.click(getByTestId('toolbar-create-text'))
    expect(getByText('元素 1')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))

    expect(await screen.findByText('元素 0')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('最近画布列表可以切换回上一张画布', () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()
    fireEvent.click(getByTestId('toolbar-create-text'))

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))
    expect(getByText('元素 0')).toBeTruthy()

    fireEvent.click(getByTestId('toolbar-create-rectangle'))
    expect(getByText('元素 1')).toBeTruthy()

    const previous = document.querySelectorAll('.recent-item')[0] as HTMLElement
    fireEvent.click(previous)

    expect(getByText('元素 1')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(document.querySelector('[data-element-id][data-type="text"]')).not.toBeNull()
    expect(document.querySelector('.recent-item.active')?.textContent).toContain('未命名画布')

    // 再切回新画布:确认旧/新文档没有在 reset 事件中互相覆盖
    fireEvent.click(document.querySelectorAll('.recent-item')[1] as HTMLElement)
    expect(getByText('元素 1')).toBeTruthy()
    expect(document.querySelector('[data-element-id][data-type="shape"]')).not.toBeNull()
  })

  it('执行历史入口从编辑器回到对话流', () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(screen.getByRole('button', { name: '执行历史' }))

    expect(screen.getByText('Today')).toBeTruthy()
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(false)
  })

  it('编辑器底部 Agent 输入口提交后进入对话流', async () => {
    render(<App />)
    enterWorkspace()

    fireEvent.change(screen.getByLabelText('画布指令输入'), {
      target: { value: '帮我调整当前画布' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送指令' }))

    expect(await screen.findByText('帮我调整当前画布')).toBeTruthy()
    expect(document.querySelector('.feed-shell')?.classList.contains('view-hidden')).toBe(false)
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

    // 返回对话流:Agent 消息与结果卡片仍在, 不因切换视图丢状态
    fireEvent.click(document.querySelector('.view-toggle') as HTMLElement)
    expect(await screen.findByText('已创建 6 个元素')).toBeTruthy()
    expect(screen.getByText('画一个三层架构图')).toBeTruthy()
    expect(screen.getByText('Today')).toBeTruthy()
  })

  it('StrictMode 下首轮 prompt 不会被 cleanup 误取消', async () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))

    expect(await screen.findByText('已创建 6 个元素')).toBeTruthy()
    await waitFor(() => {
      expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })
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
