/**
 * 左侧「最近画布」列表项(issue #154)的界面行为:
 * 1) 按传入顺序展示,每项显示标题、状态与相对更新时间,相对时间随时间推移更新;
 * 2) 每项都有「更多」按钮,打开后有「重命名 / 复制 / 删除」;
 * 3) 菜单里的「重命名」就地改名:回车提交、Esc 取消、名称未被接受时保留原名称;
 * 4) 点击条目主体才是切换画布,点「更多」按钮与菜单不会切换;
 * 5) 点击菜单以外的位置或按 Esc 收起菜单,焦点回到它自己的「更多」按钮。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Sidebar, type SidebarProps } from '../ui/Sidebar'

/** 固定的「现在」:2026-12-06 12:00(本地时间) */
const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime()
const MINUTE = 60_000

const RELEASE = { id: 'release', title: '发布计划', active: true, elementCount: 3, updatedAt: NOW }
const PROTOTYPE = {
  id: 'prototype',
  title: '原型草图',
  active: false,
  elementCount: 1,
  updatedAt: NOW - 3 * MINUTE - 2_000,
}
const NOTES = {
  id: 'notes',
  title: '会议纪要',
  active: false,
  elementCount: 2,
  updatedAt: new Date(2026, 11, 5, 9, 0, 0).getTime(),
}

function renderSidebar(overrides: Partial<SidebarProps> = {}) {
  const callbacks = {
    onSwitchCanvas: vi.fn(),
    onRenameCanvas: vi.fn(() => true),
    onDuplicateCanvas: vi.fn(),
    onDeleteCanvas: vi.fn(),
  }
  const view = render(
    <Sidebar
      onFocusAgent={() => {}}
      onNewCanvas={() => {}}
      onClearAllCanvas={() => {}}
      onShowCanvas={() => {}}
      onShowHistory={() => {}}
      activeView="canvas"
      canvases={[RELEASE, PROTOTYPE, NOTES]}
      onOpenSettings={() => {}}
      {...overrides}
      {...callbacks}
      {...overrides}
    />,
  )
  return { ...view, callbacks }
}

function item(canvasId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`.recent-item[data-canvas-id="${canvasId}"]`)
  if (element === null) throw new Error(`列表里没有画布 ${canvasId}`)
  return element
}

function itemTexts(className: string): (string | undefined)[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`.recent-item ${className}`)).map(
    (element) => element.textContent ?? undefined,
  )
}

function openItemMenu(canvasId: string): HTMLElement {
  fireEvent.click(within(item(canvasId)).getByTestId('recent-canvas-menu-button'))
  return screen.getByTestId('recent-canvas-menu')
}

function menuItemNames(menu: HTMLElement): string[] {
  return Array.from(menu.querySelectorAll('[role="menuitem"]')).map(
    (element) => element.textContent ?? '',
  )
}

describe('最近画布列表项(issue #154)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('按传入顺序展示画布,每项显示标题、状态与相对更新时间', () => {
    renderSidebar()

    expect(itemTexts('.recent-name')).toEqual(['发布计划', '原型草图', '会议纪要'])
    expect(itemTexts('.recent-meta')).toEqual(['当前', '1 个元素', '2 个元素'])
    expect(itemTexts('.recent-time')).toEqual(['刚刚', '3 分钟前', '昨天'])
    // 只有当前画布带 aria-current="page"
    expect(
      Array.from(document.querySelectorAll('.recent-item-main')).map((button) =>
        button.getAttribute('aria-current'),
      ),
    ).toEqual(['page', null, null])
  })

  it('相对时间随时间推移更新:「刚刚」过半小时变成「31 分钟前」', () => {
    renderSidebar({ canvases: [{ ...RELEASE, updatedAt: NOW - 10_000 }] })
    expect(itemTexts('.recent-time')).toEqual(['刚刚'])

    act(() => {
      vi.advanceTimersByTime(31 * MINUTE)
    })

    expect(itemTexts('.recent-time')).toEqual(['31 分钟前'])
  })

  it('没有传入更新时间的画布不显示相对时间', () => {
    renderSidebar({ canvases: [{ id: 'legacy', title: '旧画布', active: true, elementCount: 0 }] })
    expect(document.querySelectorAll('.recent-time')).toHaveLength(0)
    expect(itemTexts('.recent-meta')).toEqual(['当前'])
  })

  it('「更多」按钮打开的菜单提供「重命名 / 复制 / 删除」,不会顺带切换画布', () => {
    const { callbacks } = renderSidebar()

    const menu = openItemMenu(PROTOTYPE.id)

    expect(menuItemNames(menu)).toEqual(['重命名', '复制', '删除'])
    expect(callbacks.onSwitchCanvas).not.toHaveBeenCalled()

    fireEvent.click(within(menu).getByTestId('recent-canvas-duplicate'))
    expect(callbacks.onDuplicateCanvas).toHaveBeenCalledWith(PROTOTYPE.id)
    expect(screen.queryByTestId('recent-canvas-menu')).toBeNull()

    fireEvent.click(within(openItemMenu(PROTOTYPE.id)).getByTestId('recent-canvas-delete'))
    expect(callbacks.onDeleteCanvas).toHaveBeenCalledWith(PROTOTYPE.id)
    expect(callbacks.onSwitchCanvas).not.toHaveBeenCalled()
  })

  it('菜单里的「重命名」就地改名:输入框预填原名,回车提交', () => {
    const { callbacks } = renderSidebar()

    fireEvent.click(within(openItemMenu(PROTOTYPE.id)).getByTestId('recent-canvas-rename'))
    const input = within(item(PROTOTYPE.id)).getByTestId('recent-canvas-rename-input')
    expect((input as HTMLInputElement).value).toBe('原型草图')

    fireEvent.change(input, { target: { value: '路线图' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(callbacks.onRenameCanvas).toHaveBeenCalledWith(PROTOTYPE.id, '路线图')
    expect(screen.queryByTestId('recent-canvas-rename-input')).toBeNull()
  })

  it('重命名时按 Esc 取消:不提交,名称保持不变', () => {
    const { callbacks } = renderSidebar()

    fireEvent.click(within(openItemMenu(PROTOTYPE.id)).getByTestId('recent-canvas-rename'))
    const input = within(item(PROTOTYPE.id)).getByTestId('recent-canvas-rename-input')
    fireEvent.change(input, { target: { value: '路线图' } })
    fireEvent.keyDown(input, { key: 'Escape' })

    expect(callbacks.onRenameCanvas).not.toHaveBeenCalled()
    expect(screen.queryByTestId('recent-canvas-rename-input')).toBeNull()
    expect(within(item(PROTOTYPE.id)).getByText('原型草图')).toBeTruthy()
  })

  it('名称没有被接受(为空或与其它画布重名)时结束编辑并保留原名称', () => {
    const onRenameCanvas = vi.fn(() => false)
    renderSidebar({ onRenameCanvas })

    fireEvent.click(within(openItemMenu(PROTOTYPE.id)).getByTestId('recent-canvas-rename'))
    const input = within(item(PROTOTYPE.id)).getByTestId('recent-canvas-rename-input')
    fireEvent.change(input, { target: { value: '发布计划' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onRenameCanvas).toHaveBeenCalledWith(PROTOTYPE.id, '发布计划')
    expect(screen.queryByTestId('recent-canvas-rename-input')).toBeNull()
    expect(within(item(PROTOTYPE.id)).getByText('原型草图')).toBeTruthy()
  })

  it('点击条目主体切换画布;在重命名输入框里操作不会触发切换', () => {
    const { callbacks } = renderSidebar()

    // 条目主体是切换画布的按钮;「更多」按钮是另一个按钮,这里点名点主体
    fireEvent.click(within(item(RELEASE.id)).getByTestId('recent-canvas-switch'))
    expect(callbacks.onSwitchCanvas).toHaveBeenCalledTimes(1)
    expect(callbacks.onSwitchCanvas).toHaveBeenCalledWith(RELEASE.id)

    // 输入法组词过程中的回车只是在选词,不提交
    fireEvent.click(within(openItemMenu(PROTOTYPE.id)).getByTestId('recent-canvas-rename'))
    const input = within(item(PROTOTYPE.id)).getByTestId('recent-canvas-rename-input')
    fireEvent.click(input)
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })

    expect(callbacks.onSwitchCanvas).toHaveBeenCalledTimes(1)
    expect(callbacks.onRenameCanvas).not.toHaveBeenCalled()
  })

  it('点击菜单以外的位置收起菜单', () => {
    renderSidebar()
    openItemMenu(PROTOTYPE.id)

    fireEvent.pointerDown(document.body)

    expect(screen.queryByTestId('recent-canvas-menu')).toBeNull()
  })

  it('按 Esc 收起菜单,焦点回到这张画布自己的「更多」按钮', () => {
    renderSidebar()
    openItemMenu(PROTOTYPE.id)
    const menuButton = within(item(PROTOTYPE.id)).getByTestId('recent-canvas-menu-button')

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByTestId('recent-canvas-menu')).toBeNull()
    expect(document.activeElement).toBe(menuButton)
  })

  it('同一时刻最多展开一个菜单:打开另一张画布的菜单时,前一个收起', () => {
    renderSidebar()
    openItemMenu(PROTOTYPE.id)

    openItemMenu(NOTES.id)

    expect(screen.getAllByTestId('recent-canvas-menu')).toHaveLength(1)
    expect(
      within(item(PROTOTYPE.id))
        .getByTestId('recent-canvas-menu-button')
        .getAttribute('aria-expanded'),
    ).toBe('false')
  })

  it('没有传入操作回调时不显示「更多」按钮', () => {
    renderSidebar({
      onRenameCanvas: undefined,
      onDuplicateCanvas: undefined,
      onDeleteCanvas: undefined,
    })
    expect(document.querySelectorAll('[data-testid="recent-canvas-menu-button"]')).toHaveLength(0)
  })

  it('侧栏折叠态保留图标化全局搜索按钮并可打开命令面板 (#287)', () => {
    const onOpenCommandPalette = vi.fn()
    renderSidebar({
      collapsed: true,
      onOpenCommandPalette,
    })
    const searchBtn = screen.getByTestId('sidebar-search-btn')
    expect(searchBtn.getAttribute('aria-label')).toBe('搜索元素或命令…')
    fireEvent.click(searchBtn)
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1)
  })
})

it('折叠后可通过带提示的搜索按钮打开命令面板', () => {
  const open = vi.fn()
  renderSidebar({ collapsed: true, onOpenCommandPalette: open })
  const button = screen.getByRole('button', { name: /搜索元素或命令/ })
  expect(button).toHaveAttribute('data-state', 'closed')
  fireEvent.click(button)
  expect(open).toHaveBeenCalledOnce()
})
