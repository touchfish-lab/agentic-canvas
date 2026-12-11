/**
 * 主题系统、炫彩展示页、专注无界模式与就地 AI 微调集成测试：
 * 1) 浅色默认 2A（swiss-daylight）、深色默认 2B（linear-graphite）；
 * 2) 设置抽屉与顶栏主题选择器切换 8 套预设、SVG 画布底色联动与持久化；
 * 3) 独立炫彩 Showcase 页面进出无损保留既有画布与 URL ?view=showcase 入口；
 * 4) 专注无界模式按钮及 Ctrl+Shift+F 切换、HUD 展示与退出恢复此前侧栏/右侧栏状态；
 * 5) 选中元素旁「就地微调」气泡提交微调指令直达 AI 面板并触发 Mock Agent 响应。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { WORKBENCH_PREFS_KEY } from '../modelConfigPreference'
import {
  DEFAULT_DARK_PRESET,
  DEFAULT_LIGHT_PRESET,
  THEME_PRESETS,
  getThemePreset,
} from '../themePresets'

function mockPrefersColorScheme(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  })
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  if (screen.queryByTestId('right-workbench') === null) {
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  }
  await screen.findByTestId('right-workbench')
  return rendered
}

function openThemePicker() {
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
  fireEvent.click(screen.getByTestId('canvas-more-theme-item'))
}

function triggerZenFromMenu() {
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
  fireEvent.click(screen.getByTestId('canvas-more-zen-item'))
}

describe('主题系统、Showcase 展示页、专注无界与就地 AI 微调', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/')
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
    mockPrefersColorScheme(false)
  })

  afterEach(() => {
    cleanup()
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('内置 8 套主题（4 浅 + 4 深），默认浅色 2A、深色 2B', async () => {
    expect(THEME_PRESETS).toHaveLength(8)
    expect(THEME_PRESETS.filter((p) => p.polarity === 'light')).toHaveLength(4)
    expect(THEME_PRESETS.filter((p) => p.polarity === 'dark')).toHaveLength(4)
    expect(DEFAULT_LIGHT_PRESET).toBe('swiss-daylight')
    expect(DEFAULT_DARK_PRESET).toBe('linear-graphite')

    const { container, unmount } = render(<App autoSyncProviderSettings={false} />)
    const lightShell = container.querySelector('.app-shell')
    expect(lightShell?.getAttribute('data-theme')).toBe('light')
    expect(lightShell?.getAttribute('data-preset')).toBe('swiss-daylight')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.dataset.preset).toBe('swiss-daylight')
    unmount()

    window.localStorage.clear()
    mockPrefersColorScheme(true)
    const darkRender = render(<App autoSyncProviderSettings={false} />)
    const darkShell = darkRender.container.querySelector('.app-shell')
    expect(darkShell?.getAttribute('data-theme')).toBe('dark')
    expect(darkShell?.getAttribute('data-preset')).toBe('linear-graphite')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.preset).toBe('linear-graphite')
  })

  it('支持在设置抽屉与顶栏色板切换 8 套主题，联动画布 SVG 底色并跨刷新持久化', async () => {
    const first = await enterBlankWorkspace()
    const warmPaper = getThemePreset('warm-paper')
    const blueprint = getThemePreset('cyanotype-blueprint')

    // 1) 通过设置抽屉切换浅色预设 warm-paper (1A)
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: '设置' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByTestId('theme-preset-warm-paper'))

    const shell = first.container.querySelector('.app-shell')
    expect(shell?.getAttribute('data-theme')).toBe('light')
    expect(shell?.getAttribute('data-preset')).toBe('warm-paper')
    const bgRect = first.container.querySelector('[data-role="canvas-background"]')
    expect(bgRect?.getAttribute('fill')).toBe(warmPaper.canvas.background)

    // 关闭设置抽屉后通过「更多 → 主题与外观」切到深色预设 cyanotype-blueprint (5B)
    fireEvent.keyDown(window, { key: 'Escape' })
    openThemePicker()
    const popover = await screen.findByTestId('theme-picker-popover')
    fireEvent.click(within(popover).getByTestId('theme-preset-cyanotype-blueprint'))

    expect(shell?.getAttribute('data-theme')).toBe('dark')
    expect(shell?.getAttribute('data-preset')).toBe('cyanotype-blueprint')
    expect(bgRect?.getAttribute('fill')).toBe(blueprint.canvas.background)
    expect(screen.queryByTestId('theme-picker-popover')).toBeNull()

    // 校验分别记忆了各自极性的最近选择
    const saved = JSON.parse(window.localStorage.getItem(WORKBENCH_PREFS_KEY) ?? '{}') as Record<
      string,
      unknown
    >
    expect(saved.theme).toBe('dark')
    expect(saved.lightPreset).toBe('warm-paper')
    expect(saved.darkPreset).toBe('cyanotype-blueprint')

    // 切回浅色时仍恢复记忆的 warm-paper，切回深色恢复 cyanotype-blueprint
    openThemePicker()
    fireEvent.click(
      within(screen.getByTestId('theme-picker-popover')).getByRole('radio', { name: '浅' }),
    )
    expect(shell?.getAttribute('data-preset')).toBe('warm-paper')
    fireEvent.click(
      within(screen.getByTestId('theme-picker-popover')).getByRole('radio', { name: '深' }),
    )
    expect(shell?.getAttribute('data-preset')).toBe('cyanotype-blueprint')

    // 卸载重新挂载 App 验证本地持久化恢复
    first.unmount()
    const second = await enterBlankWorkspace()
    const remountShell = second.container.querySelector('.app-shell')
    expect(remountShell?.getAttribute('data-theme')).toBe('dark')
    expect(remountShell?.getAttribute('data-preset')).toBe('cyanotype-blueprint')
    expect(
      second.container.querySelector('[data-role="canvas-background"]')?.getAttribute('fill'),
    ).toBe(blueprint.canvas.background)
  })

  it('独立炫彩 Showcase 页面支持 URL 与按钮入口，选主题进入并往返不丢画布元素', async () => {
    // 1) 通过 URL ?view=showcase 直接打开炫彩展示页
    window.history.replaceState({}, '', '/?view=showcase')
    const urlRender = render(<App autoSyncProviderSettings={false} />)
    const urlShowcase = await screen.findByTestId('showcase-page')
    expect(urlShowcase.querySelectorAll('.landing-aurora').length).toBe(3)
    expect(urlShowcase.querySelector('.gradient-text')).not.toBeNull()
    // 从 Showcase 直接进入工作台
    fireEvent.click(screen.getByTestId('showcase-enter-workspace'))
    await screen.findByTestId('workbench-shell')
    urlRender.unmount()

    // 2) 从工作台「更多」菜单打开 Showcase，选定 obsidian-focus 主题进入画布
    window.localStorage.clear()
    window.history.replaceState({}, '', '/')
    const { container } = render(<App autoSyncProviderSettings={false} />)
    const appShell = container.querySelector('.app-shell')
    expect(appShell?.classList.contains('is-showcase')).toBe(false)

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(await screen.findByTestId('open-showcase-menu-item'))
    expect(await screen.findByTestId('showcase-page')).toBeTruthy()
    expect(appShell?.classList.contains('is-showcase')).toBe(true)

    fireEvent.click(screen.getByTestId('showcase-preset-obsidian-focus'))
    await screen.findByTestId('workbench-shell')
    expect(appShell?.getAttribute('data-preset')).toBe('obsidian-focus')
    expect(appShell?.getAttribute('data-theme')).toBe('dark')

    // 在工作台创建模板元素后重开 Showcase 再返回，既有元素应完整保留
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(container.querySelectorAll('[data-element-id]').length).toBeGreaterThan(0)
    })
    const countBeforeShowcase = container.querySelectorAll('[data-element-id]').length

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(await screen.findByTestId('open-showcase-menu-item'))
    expect(await screen.findByTestId('showcase-page')).toBeTruthy()

    fireEvent.click(screen.getByTestId('showcase-enter-workspace'))
    await screen.findByTestId('workbench-shell')
    expect(container.querySelectorAll('[data-element-id]').length).toBe(countBeforeShowcase)
  })

  it('专注无界模式（按钮与 Ctrl+Shift+F）隐藏边栏并显示 HUD，退出后精准恢复原展开/折叠状态', async () => {
    const { container } = await enterBlankWorkspace()
    const appShell = container.querySelector('.app-shell')!

    // 情形 A：进入专注前右侧抽屉处于展开态
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    triggerZenFromMenu()

    expect(appShell.classList.contains('is-zen-mode')).toBe(true)
    expect(screen.getByTestId('zen-hud')).toBeTruthy()

    fireEvent.click(screen.getByTestId('exit-zen-mode-btn'))
    expect(appShell.classList.contains('is-zen-mode')).toBe(false)
    expect(screen.queryByTestId('zen-hud')).toBeNull()
    expect(screen.getByTestId('right-workbench')).toBeTruthy()

    // 情形 B：先收起右侧抽屉，再用 Ctrl+Shift+F 进出专注，退出后应维持收起态
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    expect(screen.queryByTestId('right-workbench')).toBeNull()

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    expect(appShell.classList.contains('is-zen-mode')).toBe(true)
    expect(screen.getByTestId('zen-hud')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true })
    expect(appShell.classList.contains('is-zen-mode')).toBe(false)
    expect(screen.queryByTestId('right-workbench')).toBeNull()

    // 情形 C：在专注内点击 HUD「展开 AI」会退出专注并强制展开右侧抽屉
    triggerZenFromMenu()
    expect(appShell.classList.contains('is-zen-mode')).toBe(true)
    fireEvent.click(screen.getByTestId('zen-open-agent-btn'))
    expect(appShell.classList.contains('is-zen-mode')).toBe(false)
    expect(screen.getByTestId('right-workbench')).toBeTruthy()
  })

  it('选中元素工具条 AI 按钮聚焦统一画布指令栏，携带选区 Chip 提交局部指令并触发响应', async () => {
    const { container } = await enterBlankWorkspace()

    // 生成模板元素并选中一个图形节点
    fireEvent.click(screen.getByTestId('template-flow'))
    await waitFor(() => {
      expect(
        container.querySelectorAll('[data-element-id][data-type="shape"]').length,
      ).toBeGreaterThan(0)
    })

    const firstShape = container.querySelector<SVGGElement>('[data-element-id][data-type="shape"]')!
    fireEvent.click(firstShape)

    const toolbar = await screen.findByTestId('selection-toolbar')
    expect(within(toolbar).queryByTestId('selection-inline-ai-toggle')).toBeNull()
    fireEvent.click(within(toolbar).getByTestId('selection-ask-ai'))

    const commandBar = screen.getByTestId('command-bar-docked')
    const input = within(commandBar).getByLabelText('指令输入')
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '把文字精简为三个字' } })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    expect(screen.queryByTestId('selection-inline-ai-panel')).toBeNull()
    const dock = screen.getByTestId('right-workbench')
    await waitFor(
      () => {
        expect(dock.textContent).toContain('把文字精简为三个字')
      },
      { timeout: 6000 },
    )
  })
})
