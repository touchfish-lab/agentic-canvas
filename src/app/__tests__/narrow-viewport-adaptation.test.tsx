/**
 * 窄窗口适配（issue #153）组件级回归：
 * 1) 窄窗口（< 1280）默认收起右侧面板且进入工作区仍停在「AI 协作」；宽窗口行为不变；
 * 2) 尚未做出选择时默认态跟随窗口宽度变化；用户选择过之后窗口尺寸变化不改写；
 * 3) 窄窗口下「更多画布操作」收纳体检 / 导出 / 协同 / 专注四个入口，浮层挂在「更多」按钮下方；
 * 4) 命令面板提供协同命令（任何宽度可达）；
 * 5) 缩放低于 50% 时缩放条出现「恢复可读缩放」，点击后回到自动适配缩放。
 *
 * 窄窗口判定同时依赖 `window.innerWidth` 与文档根元素的布局宽度，这里用 defineProperty 覆盖二者；
 * 只覆盖 `innerWidth` 而没有布局宽度时不判为窄窗口（见 viewportLayout.ts）。
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../App'

const ORIGINAL_INNER_WIDTH = Object.getOwnPropertyDescriptor(window, 'innerWidth')
const ORIGINAL_CLIENT_WIDTH = Object.getOwnPropertyDescriptor(
  document.documentElement,
  'clientWidth',
)

/** 覆盖当前窗口宽度；同时给文档根元素一个非 0 的布局宽度，让窄窗口判定生效 */
function setViewportWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: width,
  })
}

/** 模拟窗口缩放：改宽度并派发 resize 事件（组件只在跨过阈值时更新） */
function resizeViewport(width: number): void {
  setViewportWidth(width)
  fireEvent(window, new Event('resize'))
}

function restoreViewportWidth(): void {
  if (ORIGINAL_INNER_WIDTH === undefined) {
    delete (window as unknown as Record<string, unknown>).innerWidth
  } else {
    Object.defineProperty(window, 'innerWidth', ORIGINAL_INNER_WIDTH)
  }
  if (ORIGINAL_CLIENT_WIDTH === undefined) {
    delete (document.documentElement as unknown as Record<string, unknown>).clientWidth
  } else {
    Object.defineProperty(document.documentElement, 'clientWidth', ORIGINAL_CLIENT_WIDTH)
  }
}

function enterWorkspace(): void {
  fireEvent.click(screen.getByRole('button', { name: /从空白画布开始/ }))
}

function toggleRightPanel(): HTMLElement {
  return screen.getByTestId('toggle-right-workbench-btn')
}

function rightWorkbench(): HTMLElement | null {
  return screen.queryByTestId('right-workbench')
}

function openMoreMenu(): void {
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  restoreViewportWidth()
})

describe('窄窗口下右侧面板默认收起（issue #153）', () => {
  it('1024 宽进入空白工作区默认收起，展开后仍停在「AI 协作」', () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    // 默认收起：页面上没有右侧面板，开关的 aria-pressed 反映收起
    expect(rightWorkbench()).toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'false')

    // 一键展开后进入该面板，标签仍停在「AI 协作」
    fireEvent.click(toggleRightPanel())
    expect(rightWorkbench()).not.toBeNull()
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
  })

  it('宽窗口（1440）默认展开，行为与原先一致', () => {
    setViewportWidth(1440)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    expect(rightWorkbench()).not.toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('right-tab-agent')).toHaveAttribute('aria-selected', 'true')
  })

  it('尚未做出选择时，默认态跟随窗口宽度：放宽自动展开，缩回自动收起', () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()
    expect(rightWorkbench()).toBeNull()

    resizeViewport(1440)
    expect(rightWorkbench()).not.toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'true')

    resizeViewport(1024)
    expect(rightWorkbench()).toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'false')
  })

  it('用户手动收起后，窗口尺寸变化不改写这个选择', () => {
    setViewportWidth(1440)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    // 宽窗口下用户手动收起
    fireEvent.click(toggleRightPanel())
    expect(rightWorkbench()).toBeNull()

    // 缩窄再放宽都保持收起
    resizeViewport(1024)
    expect(rightWorkbench()).toBeNull()
    resizeViewport(1920)
    expect(rightWorkbench()).toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'false')
  })

  it('窄窗口下手动展开后，放宽再缩窄都保持展开', () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    fireEvent.click(toggleRightPanel())
    expect(rightWorkbench()).not.toBeNull()

    resizeViewport(1920)
    expect(rightWorkbench()).not.toBeNull()
    resizeViewport(1024)
    expect(rightWorkbench()).not.toBeNull()
    expect(toggleRightPanel()).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('窄窗口下顶栏动作收进「更多画布操作」（issue #153）', () => {
  it('窄窗口下四个带文字按钮收进菜单，浮层挂在「更多」按钮下方', () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    // 顶栏不再直接渲染这四个动作
    expect(screen.queryByTestId('health-check-btn')).toBeNull()
    expect(screen.queryByTestId('export-menu-btn')).toBeNull()
    expect(screen.queryByTestId('collab-menu-btn')).toBeNull()
    expect(screen.queryByTestId('zen-mode-toggle-btn')).toBeNull()

    openMoreMenu()
    const menu = screen.getByTestId('canvas-more-popover')
    const moreWrap = screen.getByTestId('canvas-more-btn').parentElement as HTMLElement
    for (const testId of [
      'canvas-more-health-item',
      'canvas-more-export-item',
      'canvas-more-collab-item',
      'canvas-more-zen-item',
    ]) {
      expect(within(menu).getByTestId(testId)).toBeTruthy()
    }

    // 体检：菜单收起、体检浮层出现
    fireEvent.click(within(menu).getByTestId('canvas-more-health-item'))
    expect(screen.queryByTestId('canvas-more-popover')).toBeNull()
    const healthPopover = screen.getByTestId('health-popover')
    expect(healthPopover.textContent).toContain('画布健康体检')
    // 浮层挂在「更多」按钮的包裹层里（与按钮同一容器）
    expect(moreWrap.contains(healthPopover)).toBe(true)

    // 导出：打开同一份导出浮层，包含 SVG / PNG / JSON 三项
    openMoreMenu()
    fireEvent.click(screen.getByTestId('canvas-more-export-item'))
    const exportPopover = screen.getByTestId('export-popover')
    expect(within(exportPopover).getByTestId('export-svg-btn')).toBeTruthy()
    expect(within(exportPopover).getByTestId('export-png-btn')).toBeTruthy()
    expect(within(exportPopover).getByTestId('export-json-btn')).toBeTruthy()

    // 协同：打开协同浮层，含开关与「复制协同链接」
    openMoreMenu()
    fireEvent.click(screen.getByTestId('canvas-more-collab-item'))
    const collabPopover = screen.getByTestId('collab-popover')
    expect(within(collabPopover).getByTestId('collab-toggle-btn')).toBeTruthy()
    expect(within(collabPopover).getByTestId('collab-copy-link-btn')).toBeTruthy()

    // 专注：直接进入专注模式
    openMoreMenu()
    fireEvent.click(screen.getByTestId('canvas-more-zen-item'))
    expect(document.querySelector('.app-shell')?.classList.contains('is-zen-mode')).toBe(true)
  })

  it('宽窗口下四个按钮直接在顶栏，菜单不重复列出它们', () => {
    setViewportWidth(1440)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    expect(screen.getByTestId('health-check-btn')).toBeTruthy()
    expect(screen.getByTestId('export-menu-btn')).toBeTruthy()
    expect(screen.getByTestId('collab-menu-btn')).toBeTruthy()
    expect(screen.getByTestId('zen-mode-toggle-btn')).toBeTruthy()

    openMoreMenu()
    const menu = screen.getByTestId('canvas-more-popover')
    expect(within(menu).queryByTestId('canvas-more-health-item')).toBeNull()
    expect(within(menu).queryByTestId('canvas-more-export-item')).toBeNull()
    expect(within(menu).queryByTestId('canvas-more-collab-item')).toBeNull()
    expect(within(menu).queryByTestId('canvas-more-zen-item')).toBeNull()
  })
})

describe('命令面板提供协同入口（issue #153）', () => {
  it('窄窗口下经命令面板输入「协同」并回车可打开协同浮层', async () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    fireEvent.click(screen.getByTestId('command-palette-btn'))
    const input = screen.getByLabelText('搜索命令或画布元素')
    await waitFor(() => expect(input).toHaveFocus())
    fireEvent.change(input, { target: { value: '协同' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    const collabPopover = await screen.findByTestId('collab-popover')
    expect(within(collabPopover).getByTestId('collab-toggle-btn')).toBeTruthy()
    expect(within(collabPopover).getByTestId('collab-copy-link-btn')).toBeTruthy()
  })
})

describe('缩放低于 50% 时的一键恢复（issue #153）', () => {
  it('连续缩小到 50% 以下出现「恢复可读缩放」，点击后回到自动适配缩放', () => {
    setViewportWidth(1024)
    render(<App autoSyncProviderSettings={false} />)
    enterWorkspace()

    const readout = screen.getByTestId('zoom-reset-btn')
    expect(screen.queryByTestId('zoom-restore-readable-btn')).toBeNull()

    // 从 100% 连点缩小，直到落入 50% 以下
    const zoomOut = screen.getByTestId('zoom-out-btn')
    for (let i = 0; i < 7; i += 1) fireEvent.click(zoomOut)
    expect(Number.parseInt(readout.textContent ?? '0', 10)).toBeLessThan(50)

    const restore = screen.getByTestId('zoom-restore-readable-btn')
    expect(restore.textContent).toContain('恢复可读缩放')

    // 点击恢复：回到自动适配缩放，恢复按钮消失
    fireEvent.click(restore)
    expect(screen.queryByTestId('zoom-restore-readable-btn')).toBeNull()
    expect(Number.parseInt(readout.textContent ?? '0', 10)).toBeGreaterThanOrEqual(50)
  })
})
