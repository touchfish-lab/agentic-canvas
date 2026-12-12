import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'

afterEach(cleanup)
beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

function openBlankWorkspace(): void {
  fireEvent.click(screen.getByRole('button', { name: '从空白画布开始' }))
}

describe('M2 工作区交互打磨、归因图例、导出与协同集成', () => {
  it('视口缩放栏支持放大、缩小、重置 100% 与 Ctrl+滚轮缩放', () => {
    render(<App />)
    openBlankWorkspace()

    const resetBtn = screen.getByTestId('zoom-reset-btn')
    expect(resetBtn.textContent).toBe('100%')

    fireEvent.click(screen.getByTestId('zoom-in-btn'))
    expect(resetBtn.textContent).toBe('110%')

    fireEvent.click(screen.getByTestId('zoom-out-btn'))
    fireEvent.click(screen.getByTestId('zoom-out-btn'))
    expect(resetBtn.textContent).toBe('90%')

    // Ctrl + 滚轮向上放大
    const stage = document.querySelector('.canvas-stage') as HTMLElement
    fireEvent.wheel(stage, { ctrlKey: true, deltaY: -100 })
    expect(resetBtn.textContent).toBe('98%')

    // 点击百分比读数重置回 100%
    fireEvent.click(resetBtn)
    expect(resetBtn.textContent).toBe('100%')
  })

  it('支持双击连线弹出内联编辑器修改连线文字标签, 并同步至右侧检查器', () => {
    render(<App />)
    openBlankWorkspace()

    // 点击模板一键生成含节点与连线的流程图
    fireEvent.click(screen.getByTestId('template-flow'))

    const connectorHit = document.querySelector(
      '[data-type="connector"] [data-role="connector-hit"]',
    ) as SVGPathElement
    expect(connectorHit).not.toBeNull()

    fireEvent.dblClick(connectorHit)
    const editor = screen.getByTestId('inline-text-editor') as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: '审批通过' } })
    fireEvent.keyDown(editor, { key: 'Enter' })

    expect(document.querySelector('[data-role="connector-label"]')?.textContent).toBe('审批通过')
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    // 图层行改为「类型 + 名称」的可读名称，不再显示元素 ID
    expect(document.querySelector('.inspector')?.textContent).toContain('连线「审批通过」')
  })

  it('归因图例区分用户与 AI Agent 元素, 支持一键聚光筛选与显示切换', async () => {
    render(<App />)

    // 先通过 Mock Agent 创建 6 个元素 (origin: 'agent')
    fireEvent.change(screen.getByLabelText('指令输入'), {
      target: { value: '生成架构图' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByText('已创建 6 个元素')).toBeTruthy()

    // 切到画布视图并手动新增 1 个矩形 (origin: 'user')
    fireEvent.click(document.querySelector('.view-toggle') as HTMLElement)
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))

    // 默认保持纯净画布，不渲染归因角标与浮层图例
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    expect(document.querySelector('[data-role="attribution-badge"]')).toBeNull()

    // 手动开启归因按钮后展示图例并支持按来源筛选
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    const legend = screen.getByTestId('attribution-legend')
    expect(legend.textContent).toContain('我1')
    expect(legend.textContent).toContain('AI6')

    // 点击筛选「我」, AI 创建的元素应进入弱化半透明态
    fireEvent.click(screen.getByTestId('attribution-filter-user'))
    const agentGroup = document.querySelector(
      '[data-element-id][data-attribution="agent"]',
    ) as HTMLElement
    expect(agentGroup?.style.opacity).toBe('0.25')

    // 关闭归因按钮后隐藏角标与图例
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    expect(document.querySelector('[data-role="attribution-badge"]')).toBeNull()
  })

  it('顶栏导出菜单与协同开关均可用, 协同服务离线时优雅降级单机且不阻塞编辑', async () => {
    const downloads: string[] = []
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download)
    })

    render(<App />)
    openBlankWorkspace()
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))

    // 打开导出弹层并触发 SVG / JSON 导出
    fireEvent.click(screen.getByTestId('export-menu-btn'))
    expect(screen.getByTestId('export-popover')).toBeTruthy()
    fireEvent.click(screen.getByTestId('export-svg-btn'))
    expect(screen.queryByTestId('export-popover')).toBeNull()

    fireEvent.click(screen.getByTestId('export-menu-btn'))
    fireEvent.click(screen.getByTestId('export-json-btn'))
    expect(screen.queryByTestId('export-popover')).toBeNull()
    expect(downloads).toEqual(['未命名画布.svg', '未命名画布.json'])
    clickSpy.mockRestore()

    // 打开协同弹层并切换至协同模式(jsdom 下无真实 WS 服务, 应平滑进入单机兜底态而不抛异常)
    fireEvent.click(screen.getByTestId('collab-menu-btn'))
    expect(screen.getByTestId('collab-popover')).toBeTruthy()
    fireEvent.click(screen.getByTestId('collab-toggle-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('collab-toggle-btn').textContent).toBe('已开启')
    })

    // 即使协同连接未就绪/降级, 本地创建元素依旧立即可用 (D18)
    fireEvent.click(screen.getByTestId('toolbar-create-circle'))
    expect(screen.getByText('元素 2')).toBeTruthy()
  })
})
