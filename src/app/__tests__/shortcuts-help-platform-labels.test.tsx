/**
 * 快捷键帮助面板、平台化文案与保存快捷键(issue #157)App 级集成测试:
 * 1) 固定 Windows 平台信号后,整个工作台(含悬停提示与帮助面板)不出现 ⌘,
 *    侧栏搜索按钮、顶栏悬停提示、命令面板、帮助面板四处写法一致;固定 macOS 信号后显示 ⌘ / ⇧;
 * 2) 顶栏「?」按钮、命令面板「查看快捷键」与按键 `?` 三个入口都能打开帮助面板,
 *    Esc 关闭且焦点归还;焦点在输入框内时按 `?` 不打开;
 * 3) 帮助面板打开期间画布快捷键不生效,关闭后恢复;
 * 4) Ctrl+S / Cmd+S 的默认行为被阻止并出现「画布已自动保存」提示(焦点在输入框内、弹窗打开时同样成立);
 * 5) 首次进入工作台出现指向帮助入口的提示,关闭 / 到时自动消失 / 打开帮助面板后写入本地偏好且不再出现。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { SHORTCUTS_HINT_SEEN_KEY } from '../shortcutsHintPreference'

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

/** 界面上用户可能读到的全部文案:文本内容与 title 悬停提示 */
function collectVisibleCopy(): string {
  const parts: string[] = [document.body.textContent ?? '']
  for (const el of document.querySelectorAll<HTMLElement>('[title]')) {
    parts.push(el.getAttribute('title') ?? '')
  }
  return parts.join('\n')
}

async function enterBlankWorkspace() {
  const rendered = render(<App />)
  if (screen.queryByTestId('right-workbench') === null) {
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  }
  await screen.findByTestId('right-workbench')
  return rendered
}

/** 帮助面板里全部按键徽标的文字 */
function helpKeyLabels(): string[] {
  return Array.from(screen.getByTestId('shortcuts-help-dialog').querySelectorAll('kbd')).map(
    (node) => node.textContent ?? '',
  )
}

function helpButton(): HTMLElement {
  return screen.getByTestId('shortcuts-help-btn')
}

function agentInput(): HTMLElement {
  return screen.getByLabelText('指令输入')
}

async function openHelpAndAssertOpen(): Promise<HTMLElement> {
  const dialog = await screen.findByTestId('shortcuts-help-dialog')
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  return dialog
}

async function closeHelpWithEscape(): Promise<void> {
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByTestId('shortcuts-help-dialog')).toBeNull())
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  restoreKeyboardPlatform()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('快捷键文案按平台显示(issue #157)', () => {
  it('Windows 下界面不出现 ⌘,侧栏、顶栏悬停提示、命令面板与帮助面板四处写法一致', async () => {
    stubKeyboardPlatform('Win32', 'Windows')
    await enterBlankWorkspace()

    // 1. 侧栏搜索按钮:徽标与悬停提示
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const searchButton = sidebar.querySelector<HTMLElement>('.sidebar-search-btn')!
    expect(searchButton.querySelector('kbd')?.textContent).toBe('Ctrl+K')
    expect(searchButton.getAttribute('title')).toBe('全局命令与元素搜索 (Ctrl+K)')

    // 2. 顶栏各按钮的悬停提示 & 「更多」里专注条目的快捷键提示
    const titleOf = (testId: string) => screen.getByTestId(testId).getAttribute('title')
    expect(titleOf('command-palette-btn')).toBe('全局命令面板 (Ctrl+K)')
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    expect(screen.getByTestId('canvas-more-zen-item').textContent).toContain('Ctrl+Shift+F')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('button', { name: '撤销' }).getAttribute('title')).toBe('撤销 (Ctrl+Z)')
    expect(screen.getByRole('button', { name: '重做' }).getAttribute('title')).toBe(
      '重做 (Ctrl+Shift+Z)',
    )
    expect(titleOf('zoom-in-btn')).toBe('放大 (Ctrl+滚轮)')
    expect(titleOf('zoom-out-btn')).toBe('缩小 (Ctrl+滚轮)')
    expect(titleOf('shortcuts-help-btn')).toBe('查看键盘快捷键 (?)')

    // 3. 命令面板:专注模式的快捷键徽标与顶栏按钮的提示是同一个写法;「查看快捷键」条目存在
    //   (issue #156 起快捷键显示在行尾的徽标里,不再占用归类说明)
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    const palette = await screen.findByTestId('command-palette')
    const searchInput = within(palette).getByLabelText('搜索命令或画布元素')
    fireEvent.change(searchInput, { target: { value: '专注' } })
    const zenItem = within(palette).getByText('进入专注无界模式').closest('.command-item')!
    expect(zenItem.querySelector('.command-item-shortcut')?.textContent).toBe('Ctrl+Shift+F')
    // 「查看快捷键」条目本身也带按键提示
    fireEvent.change(searchInput, { target: { value: '快捷键' } })
    const helpItem = within(palette).getByText('查看快捷键').closest('.command-item')!
    expect(helpItem.querySelector('.command-item-shortcut')?.textContent).toBe('?')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())

    // 4. 帮助面板
    fireEvent.click(helpButton())
    const dialog = await openHelpAndAssertOpen()
    expect(dialog).toHaveAttribute('data-keyboard-platform', 'windows')
    expect(helpKeyLabels()).toEqual(
      expect.arrayContaining(['Ctrl+K', 'Ctrl+Shift+F', 'Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+S']),
    )

    // 5. 对话输入框下方的发送 / 换行提示: 由 app 层按平台格式化后传给 Agent 面板(面板层不引用 app 层)
    //    工作区里内联区与右侧舱各有一个面板实例, 每个实例的提示都必须是同一个写法
    const hints = screen.getAllByTestId('composer-shortcut-hint')
    expect(hints.length).toBeGreaterThan(0)
    for (const hint of hints) expect(hint).toHaveTextContent('Enter 发送 · Shift+Enter 换行')

    // 以上各处连同其余界面文案里都不出现 macOS 的键位符号
    expect(collectVisibleCopy()).not.toMatch(/[⌘⇧⌥⌃]/)
  })

  it('macOS 下显示 ⌘ / ⇧,四处同样一致', async () => {
    stubKeyboardPlatform('MacIntel', 'macOS')
    await enterBlankWorkspace()

    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    const searchButton = sidebar.querySelector<HTMLElement>('.sidebar-search-btn')!
    expect(searchButton.querySelector('kbd')?.textContent).toBe('⌘K')
    expect(searchButton.getAttribute('title')).toBe('全局命令与元素搜索 (⌘K)')
    expect(screen.getByTestId('command-palette-btn').getAttribute('title')).toBe(
      '全局命令面板 (⌘K)',
    )
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    expect(screen.getByTestId('canvas-more-zen-item').textContent).toContain('⇧⌘F')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('button', { name: '撤销' }).getAttribute('title')).toBe('撤销 (⌘Z)')
    expect(screen.getByRole('button', { name: '重做' }).getAttribute('title')).toBe('重做 (⇧⌘Z)')
    // 对话输入框下方的发送 / 换行提示同样按平台格式化(由 app 层生成后传给 Agent 面板)
    const hints = screen.getAllByTestId('composer-shortcut-hint')
    expect(hints.length).toBeGreaterThan(0)
    for (const hint of hints) expect(hint).toHaveTextContent('Enter 发送 · ⇧Enter 换行')

    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
    const palette = await screen.findByTestId('command-palette')
    const searchInput = within(palette).getByLabelText('搜索命令或画布元素')
    fireEvent.change(searchInput, { target: { value: '专注' } })
    const zenItem = within(palette).getByText('进入专注无界模式').closest('.command-item')!
    expect(zenItem.querySelector('.command-item-shortcut')?.textContent).toBe('⇧⌘F')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('command-palette')).toBeNull())

    fireEvent.click(helpButton())
    const dialog = await openHelpAndAssertOpen()
    expect(dialog).toHaveAttribute('data-keyboard-platform', 'mac')
    expect(helpKeyLabels()).toEqual(expect.arrayContaining(['⌘K', '⇧⌘F', '⌘Z', '⇧⌘Z', '⌘S']))
    expect(dialog.textContent).not.toContain('Ctrl')
  })
})

describe('快捷键帮助面板的入口与键盘操作(issue #157)', () => {
  it('点击顶栏「?」打开面板,按 Esc 关闭且焦点归还给「?」按钮', async () => {
    await enterBlankWorkspace()

    helpButton().focus()
    fireEvent.click(helpButton())
    await openHelpAndAssertOpen()

    // 面板打开期间:整个工作区(顶栏「?」按钮所在的层)被标记 inert,不可交互,焦点在面板内
    const workspaceLayer = helpButton().closest('section.workspace')!
    expect(workspaceLayer).toHaveAttribute('inert')
    expect(screen.getByTestId('shortcuts-help-dialog')).toContainElement(
      document.activeElement as HTMLElement,
    )
    await closeHelpWithEscape()
    expect(workspaceLayer).not.toHaveAttribute('inert')
    expect(helpButton()).toHaveFocus()
  })

  it('按 ? 打开面板(焦点在页面主体上),Esc 关闭后焦点回到顶栏「?」按钮', async () => {
    await enterBlankWorkspace()
    screen.getByLabelText('指令输入').blur()
    expect(document.activeElement).toBe(document.body)

    const dispatched = fireEvent.keyDown(document.body, { key: '?' })
    expect(dispatched).toBe(false)
    await openHelpAndAssertOpen()

    await closeHelpWithEscape()
    expect(helpButton()).toHaveFocus()
  })

  it('命令面板「查看快捷键」打开面板:面板关闭后命令面板不恢复,焦点回到顶栏「?」按钮', async () => {
    await enterBlankWorkspace()

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    const palette = await screen.findByTestId('command-palette')
    const searchInput = within(palette).getByLabelText('搜索命令或画布元素')
    fireEvent.change(searchInput, { target: { value: '快捷键' } })
    fireEvent.click(within(palette).getByText('查看快捷键'))

    await openHelpAndAssertOpen()
    expect(screen.queryByTestId('command-palette')).toBeNull()

    await closeHelpWithEscape()
    expect(helpButton()).toHaveFocus()
  })

  it('焦点在输入框内时按 ? 不打开面板(属于正常打字)', async () => {
    await enterBlankWorkspace()
    const input = agentInput()
    input.focus()
    expect(input).toHaveFocus()

    const dispatched = fireEvent.keyDown(input, { key: '?' })

    expect(dispatched).toBe(true)
    expect(screen.queryByTestId('shortcuts-help-dialog')).toBeNull()
  })

  it('面板打开期间再按一次 ? 关闭面板,且不会被同一个按键重新打开', async () => {
    await enterBlankWorkspace()
    fireEvent.keyDown(document.body, { key: '?' })
    await openHelpAndAssertOpen()

    fireEvent.keyDown(document.body, { key: '?' })

    await waitFor(() => expect(screen.queryByTestId('shortcuts-help-dialog')).toBeNull())
  })

  it('面板打开期间画布快捷键不生效,Esc 只关闭面板不清空选中,关闭后快捷键恢复', async () => {
    const { container } = await enterBlankWorkspace()
    for (const testId of ['toolbar-create-rectangle', 'toolbar-create-star']) {
      fireEvent.doubleClick(screen.getByTestId(testId))
    }
    fireEvent.click(container.querySelector('[data-element-id]')!)
    expect(screen.getByTestId('selection-toolbar')).toBeTruthy()

    fireEvent.click(helpButton())
    await openHelpAndAssertOpen()
    const canvasBefore = container.querySelector('[data-component="canvas-view"]')!.innerHTML
    const panModeBefore = screen
      .getByRole('button', { name: '平移模式' })
      .getAttribute('aria-pressed')

    for (const [key, modifiers] of [
      ['Delete', {}],
      ['Backspace', {}],
      ['ArrowDown', {}],
      ['ArrowDown', { shiftKey: true }],
      ['v', {}],
      ['h', {}],
      ['a', { ctrlKey: true }],
      ['k', { ctrlKey: true }],
      [' ', { code: 'Space' }],
    ] as const) {
      fireEvent.keyDown(document.body, { key, ...modifiers })
    }

    expect(container.querySelector('[data-component="canvas-view"]')!.innerHTML).toBe(canvasBefore)
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(screen.getByRole('button', { name: '平移模式' }).getAttribute('aria-pressed')).toBe(
      panModeBefore,
    )
    expect(screen.getByTestId('shortcuts-help-dialog')).toBeTruthy()

    await closeHelpWithEscape()
    // Esc 关闭面板不会连带清空画布选中
    expect(screen.getByTestId('selection-toolbar')).toBeTruthy()

    // 关闭后同样的按键立即恢复作用
    fireEvent.keyDown(document.body, { key: 'Delete' })
    expect(screen.queryByTestId('selection-toolbar')).toBeNull()
    expect(container.querySelectorAll('[data-element-id]')).toHaveLength(1)
  })
})

describe('保存快捷键(issue #157)', () => {
  it('Ctrl+S 与 Cmd+S 的默认行为被阻止,并出现「画布已自动保存」提示', async () => {
    await enterBlankWorkspace()

    for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
      // dispatchEvent 返回 false 表示默认行为已被阻止
      const dispatched = fireEvent.keyDown(document.body, { key: 's', ...modifiers })
      expect(dispatched).toBe(false)
      const toast = await screen.findByTestId('workbench-toast')
      expect(toast.textContent).toContain('画布已自动保存')
    }

    // 对照:没有修饰键的 s 不在拦截范围内
    expect(fireEvent.keyDown(document.body, { key: 's' })).toBe(true)
  })

  it('焦点在输入框内或模态弹窗打开时,保存快捷键同样被阻止', async () => {
    await enterBlankWorkspace()

    const input = agentInput()
    input.focus()
    expect(fireEvent.keyDown(input, { key: 's', ctrlKey: true })).toBe(false)
    expect(input).toHaveValue('')

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    await screen.findByTestId('confirm-dialog-close-canvas')

    expect(fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })).toBe(false)
    expect(screen.getByTestId('confirm-dialog-close-canvas')).toBeTruthy()
    expect(await screen.findByTestId('workbench-toast')).toHaveTextContent('画布已自动保存')
  })
})

describe('首次进入工作台的一次性帮助提示(issue #157)', () => {
  it('首次进入工作台出现指向帮助入口的提示;关闭后写入本地偏好,再次进入不再出现', async () => {
    expect(window.localStorage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBeNull()

    const first = await enterBlankWorkspace()
    const hint = screen.getByTestId('shortcuts-hint-toast')
    expect(hint.textContent).toContain('查看全部快捷键')
    // 提示指向帮助入口,并带可直接打开帮助面板与关闭的按钮
    expect(hint.textContent).toContain('?')
    expect(within(hint).getByTestId('shortcuts-hint-open')).toHaveTextContent('查看快捷键')
    expect(within(hint).getByTestId('shortcuts-hint-close')).toBeTruthy()

    fireEvent.click(within(hint).getByTestId('shortcuts-hint-close'))

    await waitFor(() => expect(screen.queryByTestId('shortcuts-hint-toast')).toBeNull())
    expect(window.localStorage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBe('true')
    first.unmount()

    // 本地偏好已有记录:再次进入工作台不再出现
    await enterBlankWorkspace()
    expect(screen.queryByTestId('shortcuts-hint-toast')).toBeNull()
  })

  it('点击提示上的「查看快捷键」直接打开帮助面板,提示收起并记为已看过', async () => {
    await enterBlankWorkspace()

    fireEvent.click(screen.getByTestId('shortcuts-hint-open'))

    await openHelpAndAssertOpen()
    expect(screen.queryByTestId('shortcuts-hint-toast')).toBeNull()
    expect(window.localStorage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBe('true')
  })

  it('提示到时自动消失,并同样记为已看过', () => {
    // 进入工作台之前就接管定时器,提示的自动消失定时器才会落在可控的假定时器上
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // 以下渲染都是同步提交的,不依赖等待型查询
      render(<App />)
      expect(screen.getByTestId('shortcuts-hint-toast')).toBeTruthy()
      expect(window.localStorage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBeNull()

      // 9.9 秒时仍在,满 10 秒才消失并写入本地偏好
      act(() => {
        vi.advanceTimersByTime(9_900)
      })
      expect(screen.getByTestId('shortcuts-hint-toast')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(100)
      })

      expect(screen.queryByTestId('shortcuts-hint-toast')).toBeNull()
      expect(window.localStorage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBe('true')
    } finally {
      vi.useRealTimers()
    }
  })
})
