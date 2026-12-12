import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'

afterEach(cleanup)
beforeEach(() => window.localStorage.clear())
const click = (id: string) => fireEvent.click(screen.getByTestId(id))
const input = () => screen.getByLabelText('指令输入')
describe('精简侧栏与工作台导航', () => {
  it('冷启动保留画布与设置，按需展开助手', () => {
    render(<App />)
    expect(document.querySelector('.canvas-stage')).toBeVisible()
    expect(document.querySelector('.sidebar-settings-btn')).toBeVisible()
    for (const id of ['canvas', 'history', 'agent'])
      expect(screen.queryByTestId('nav-' + id)).toBeNull()
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    click('toggle-right-workbench-btn')
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
  })
  it.each([
    ['agent', 'AI 助手'],
    ['audit', '轨迹'],
    ['inspector', '属性'],
  ])('抽屉切到 %s 后收起再展开，保持标签和画布', (id, label) => {
    render(<App />)
    click('toggle-right-workbench-btn')
    const tab = 'right-tab-' + id
    click(tab)
    expect(screen.getByTestId(tab)).toHaveTextContent(label!)
    expect(screen.getAllByRole('tab', { selected: true })).toEqual([screen.getByTestId(tab)])
    click('drawer-close-btn')
    expect(screen.queryByTestId(tab)).toBeNull()
    click('toggle-right-workbench-btn')
    expect(screen.getByTestId(tab)).toHaveAttribute('aria-selected', 'true')
    expect(document.querySelector('.canvas-stage')).toBeVisible()
    if (id === 'audit') expect(screen.getByTestId('audit-timeline')).toBeVisible()
  })
  it('切换底栏、抽屉、轨迹和全屏助手时保留唯一草稿，未提交不触发执行', async () => {
    render(<App />)
    fireEvent.change(input(), { target: { value: '初稿' } })
    click('toggle-right-workbench-btn')
    expect(input()).toHaveValue('初稿')
    fireEvent.change(input(), { target: { value: '修改后的草稿' } })
    click('right-tab-audit')
    expect(input()).toHaveValue('修改后的草稿')
    click('right-tab-agent')
    click('command-bar-expand-pill')
    await waitFor(() => expect(input()).toHaveFocus())
    expect(screen.queryByTestId('right-workbench')).toBeNull()
    click('canvas-more-btn')
    expect(screen.getByTestId('open-feed-view-menu-item')).toHaveTextContent('AI 助手')
    click('open-feed-view-menu-item')
    expect(screen.getByRole('heading', { name: 'AI 助手' })).toBeVisible()
    expect(input()).toHaveValue('修改后的草稿')
    click('feed-back-to-canvas')
    expect(input()).toHaveValue('修改后的草稿')
    expect(screen.queryByTestId('exec-episode-summary')).toBeNull()
  })
})
