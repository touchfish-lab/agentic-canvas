/**
 * 命令面板键盘操作(issue #156)App 级集成测试:
 * 1) Ctrl+K 打开 → 方向键选到「进入专注无界模式」→ Enter 进入专注模式,再执行一次退出;
 * 2) 面板打开期间方向键只作用于面板,背后的画布不受影响;Esc 关闭后焦点回到打开前的元素;
 * 3) 行尾快捷键徽标与帮助面板同一口径(Windows:Ctrl+Shift+F / ?;macOS:⇧⌘F / ?),
 *    没有快捷键的命令不显示徽标;
 * 4) 键盘执行「查看快捷键」同样能打开帮助面板。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { THEME_PRESETS } from '../themePresets'

/** 固定浏览器平台信号:`userAgentData.platform` 与 `navigator.platform` */
function stubKeyboardPlatform(platform: string, userAgentDataPlatform: string): void {
  Object.defineProperty(window.navigator, 'platform', { configurable: true, value: platform })
  Object.defineProperty(window.navigator, 'userAgentData', {
    configurable: true,
    value: { platform: userAgentDataPlatform },
  })
}

/** 还原为 jsdom 的默认信号(platform 为空串、没有 userAgentData) */
function restoreKeyboardPlatform(): void {
  const nav = window.navigator as { platform?: string; userAgentData?: unknown }
  delete nav.platform
  delete nav.userAgentData
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  await screen.findByTestId('right-workbench')
  return rendered
}

/** 按 Ctrl+K 打开命令面板 */
async function openPalette(): Promise<HTMLElement> {
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
  const palette = await screen.findByTestId('command-palette')
  expect(within(palette).getByRole('combobox')).toHaveFocus()
  return palette
}

function searchInput(palette: HTMLElement): HTMLElement {
  return within(palette).getByRole('combobox', { name: '搜索命令或画布元素' })
}

function options(palette: HTMLElement): HTMLElement[] {
  return within(palette).getAllByRole('option')
}

/** 面板里恰好被高亮的那一条 */
function highlightedOption(palette: HTMLElement): HTMLElement {
  const selected = options(palette).filter((node) => node.getAttribute('aria-selected') === 'true')
  expect(selected).toHaveLength(1)
  return selected[0]!
}

/** 帮助面板「全局」分组里某条操作说明对应的按键徽标文字 */
function helpKeyFor(action: string): string {
  const dialog = screen.getByTestId('shortcuts-help-dialog')
  const row = within(dialog)
    .getAllByRole('row')
    .find((node) => node.querySelector('th')?.textContent === action)
  return row?.querySelector('kbd')?.textContent ?? ''
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
  stubKeyboardPlatform('Win32', 'Windows')
})

afterEach(() => {
  cleanup()
  restoreKeyboardPlatform()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('命令面板键盘操作(issue #156)', () => {
  it('Ctrl+K 打开后默认高亮第一项,方向键选到「进入专注无界模式」再回车即进入专注模式,再执行一次退出', async () => {
    const { container } = await enterBlankWorkspace()
    const appShell = container.querySelector('.app-shell')!
    expect(appShell).not.toHaveClass('is-zen-mode')

    let palette = await openPalette()
    // 不带查询时显示前 14 项(12 条命令加前 2 套主题),默认高亮第一项
    let items = options(palette)
    expect(items).toHaveLength(14)
    expect(highlightedOption(palette)).toBe(items[0])
    // 按名称找目标项:列表里还有别的命令,不要依赖绝对下标(#154 起命令列表还会增加)
    let target = items.findIndex(
      (item) => item.querySelector('.command-item-label')?.textContent === '进入专注无界模式',
    )
    expect(target).toBeGreaterThan(0)

    for (let step = 0; step < target; step += 1) {
      fireEvent.keyDown(searchInput(palette), { key: 'ArrowDown' })
    }
    expect(highlightedOption(palette)).toBe(items[target])
    expect(searchInput(palette)).toHaveAttribute('aria-activedescendant', items[target]!.id)
    // 右侧协作舱仍是打开的:仅移动高亮不会执行命令
    expect(appShell).not.toHaveClass('is-zen-mode')

    fireEvent.keyDown(searchInput(palette), { key: 'Enter' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(appShell).toHaveClass('is-zen-mode')

    // 专注模式下同一条命令变为「退出专注无界模式」
    palette = await openPalette()
    items = options(palette)
    target = items.findIndex(
      (item) => item.querySelector('.command-item-label')?.textContent === '退出专注无界模式',
    )
    expect(target).toBeGreaterThan(0)
    for (let step = 0; step < target; step += 1) {
      fireEvent.keyDown(searchInput(palette), { key: 'ArrowDown' })
    }
    expect(highlightedOption(palette)).toBe(items[target])
    fireEvent.keyDown(searchInput(palette), { key: 'Enter' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(appShell).not.toHaveClass('is-zen-mode')
  })

  it('面板打开期间方向键与上下循环只移动面板内的高亮,背后的画布不变', async () => {
    const { container } = await enterBlankWorkspace()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const canvasView = container.querySelector('[data-component="canvas-view"]')!
    const canvasBefore = canvasView.innerHTML

    const palette = await openPalette()
    const items = options(palette)
    fireEvent.keyDown(searchInput(palette), { key: 'ArrowUp' })
    expect(highlightedOption(palette)).toBe(items[items.length - 1])
    for (let step = 0; step < 3; step += 1) {
      fireEvent.keyDown(searchInput(palette), { key: 'ArrowDown' })
    }
    expect(highlightedOption(palette)).toBe(items[2])
    // 选中元素没有被方向键挪动,选中态与创作工具也不变
    expect(canvasView.innerHTML).toBe(canvasBefore)
    expect(screen.getByTestId('selection-toolbar')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(canvasView.innerHTML).toBe(canvasBefore)
  })

  it('Esc 关闭面板后焦点回到打开前的元素', async () => {
    await enterBlankWorkspace()
    const agentInput = screen.getByLabelText('指令输入')
    agentInput.focus()

    const palette = await openPalette()
    fireEvent.keyDown(searchInput(palette), { key: 'ArrowDown' })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(agentInput).toHaveFocus()

    // 经顶栏入口按钮打开:关闭后焦点回到该按钮
    // (真实浏览器里按下鼠标时按钮先获得焦点;jsdom 不模拟这一步,这里先让按钮获得焦点再点击)
    const paletteButton = screen.getByTestId('command-palette-btn')
    paletteButton.focus()
    fireEvent.click(paletteButton)
    await screen.findByTestId('command-palette')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    expect(paletteButton).toHaveFocus()
  })

  it('有快捷键的命令在行尾显示按键徽标,与帮助面板同一口径;没有快捷键的不显示(Windows 键位)', async () => {
    await enterBlankWorkspace()
    const palette = await openPalette()
    const items = options(palette)
    const itemOf = (label: string) =>
      items.find((node) => node.querySelector('.command-item-label')?.textContent === label)!
    const badgeOf = (label: string) =>
      itemOf(label).querySelector('.command-item-shortcut')?.textContent ?? null

    expect(badgeOf('进入专注无界模式')).toBe('Ctrl+Shift+F')
    expect(badgeOf('查看快捷键')).toBe('?')
    // 其余命令(右侧面板、主题、导出、新建画布、展示页与各套主题)都没有快捷键徽标
    const withBadge = items.filter((node) => node.querySelector('.command-item-shortcut') !== null)
    expect(withBadge).toHaveLength(2)
    expect(badgeOf('新建画布')).toBeNull()
    expect(badgeOf(`切换主题：${THEME_PRESETS[0]!.name}`)).toBeNull()
    // 徽标排在行尾:带归类说明的条目仍是「说明在前」,徽标不混进说明
    expect(itemOf('进入专注无界模式').lastElementChild?.textContent).toBe('Ctrl+Shift+F')
    expect(itemOf('进入专注无界模式').querySelector('.command-item-hint')).toBeNull()

    // 用键盘执行「查看快捷键」:帮助面板的写法与命令面板一致
    const helpSteps = items.indexOf(itemOf('查看快捷键'))
    expect(helpSteps).toBeGreaterThan(0)
    for (let step = 0; step < helpSteps; step += 1) {
      fireEvent.keyDown(searchInput(palette), { key: 'ArrowDown' })
    }
    expect(highlightedOption(palette)).toBe(itemOf('查看快捷键'))
    fireEvent.keyDown(searchInput(palette), { key: 'Enter' })
    await screen.findByTestId('shortcuts-help-dialog')
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(helpKeyFor('切换专注模式')).toBe('Ctrl+Shift+F')
    expect(helpKeyFor('查看快捷键')).toBe('?')
  })

  it('macOS 键位下徽标显示为 ⇧⌘F,同样与帮助面板一致', async () => {
    stubKeyboardPlatform('MacIntel', 'macOS')
    await enterBlankWorkspace()
    const palette = await openPalette()
    const items = options(palette)
    const badgeOf = (label: string) =>
      items
        .find((node) => node.querySelector('.command-item-label')?.textContent === label)
        ?.querySelector('.command-item-shortcut')?.textContent ?? null
    expect(badgeOf('进入专注无界模式')).toBe('⇧⌘F')
    expect(badgeOf('查看快捷键')).toBe('?')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())
    fireEvent.click(screen.getByTestId('shortcuts-help-btn'))
    await screen.findByTestId('shortcuts-help-dialog')
    expect(helpKeyFor('切换专注模式')).toBe('⇧⌘F')
    expect(helpKeyFor('查看快捷键')).toBe('?')
  })

  it('有内容的画布通过命令面板点击「新建画布」立即创建并切换到空白新画布 (#283)', async () => {
    await enterBlankWorkspace()
    // 先在当前画布创建元素，使其成为非空白会话
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })

    // 打开命令面板执行「新建画布」
    const palette = await openPalette()
    const newCanvasItem = options(palette).find(
      (node) => node.querySelector('.command-item-label')?.textContent === '新建画布',
    )
    expect(newCanvasItem).toBeTruthy()
    fireEvent.click(newCanvasItem!)

    await waitFor(() => {
      expect(screen.queryByTestId('command-palette')).toBeNull()
      expect(document.querySelectorAll('[data-element-id]').length).toBe(0)
    })
    // 新建后应切到「未命名画布 2」，原画布仍保留在左侧列表中
    const sidebar = screen.getByLabelText('工作区导航')
    expect(within(sidebar).getByText('未命名画布')).toBeTruthy()
    expect(within(sidebar).getByText('未命名画布 2')).toBeTruthy()
  })
})
