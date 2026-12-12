/**
 * 快捷键帮助面板(issue #157)组件级测试:
 * 1) 按「画布 / 全局 / 对话输入」分组渲染逐条核实过的清单,按键按平台格式化;
 * 2) ARIA 语义:模态弹窗、标题关联、按当前平台标注;
 * 3) 打开后焦点落在面板容器,Tab / Shift+Tab 只在面板内循环,焦点落回页面主体后也能拉回;
 * 4) Esc、再按一次 ?、关闭按钮与遮罩空白处都能关闭,Esc 不会连带触发挂在 window 上的其它监听;
 * 5) 关闭后焦点归还给打开前的焦点元素,该元素已卸载时归还给指定的入口按钮;
 * 6) 打开期间弹窗以外的同层节点被标记 inert,关闭后清除;StrictMode 重复挂载不残留。
 */

import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SHORTCUT_GROUPS } from '../../shortcutCatalog'
import { ShortcutsHelp, type ShortcutsHelpProps } from '../ShortcutsHelp'

const baseProps: ShortcutsHelpProps = {
  titleId: 'test-shortcuts-title',
  onClose: () => undefined,
}

function dialog(): HTMLElement {
  return screen.getByTestId('shortcuts-help-dialog')
}
function closeButton(): HTMLButtonElement {
  return screen.getByTestId('shortcuts-help-close')
}
function group(groupId: 'canvas' | 'global' | 'agent'): HTMLElement {
  return screen.getByTestId(`shortcuts-group-${groupId}`)
}
/** 某个分组里全部按键徽标的文字,按渲染顺序 */
function keyLabels(groupId: 'canvas' | 'global' | 'agent'): string[] {
  return Array.from(group(groupId).querySelectorAll('kbd')).map((node) => node.textContent ?? '')
}
/** 某个分组里全部操作说明,按渲染顺序 */
function actions(groupId: 'canvas' | 'global' | 'agent'): string[] {
  return Array.from(group(groupId).querySelectorAll('tbody th')).map(
    (node) => node.textContent ?? '',
  )
}

/** 模拟点击遮罩空白处:焦点离开面板回到页面主体(不触发 focusin) */
function blurToBody(): void {
  ;(document.activeElement as HTMLElement | null)?.blur()
  expect(document.activeElement).toBe(document.body)
}

/** 临时把 navigator 的平台信号固定为指定值 */
function stubNavigatorPlatform(platform: string, userAgentDataPlatform?: string) {
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value: platform,
  })
  Object.defineProperty(window.navigator, 'userAgentData', {
    configurable: true,
    value: userAgentDataPlatform === undefined ? undefined : { platform: userAgentDataPlatform },
  })
}

afterEach(() => {
  cleanup()
  Object.defineProperty(window.navigator, 'platform', { configurable: true, value: '' })
  Object.defineProperty(window.navigator, 'userAgentData', { configurable: true, value: undefined })
  vi.restoreAllMocks()
})

describe('ShortcutsHelp', () => {
  it('按画布 / 全局 / 对话输入三组列出全部已实现快捷键(Windows 键位)', () => {
    render(<ShortcutsHelp {...baseProps} platform="windows" />)

    expect(dialog().querySelector('h2')?.textContent).toBe('键盘快捷键')
    expect(Array.from(dialog().querySelectorAll('h3')).map((node) => node.textContent)).toEqual([
      '画布',
      '全局',
      '对话输入',
    ])
    // 与 issue 背景列出的清单一一对应(外加本次新增的保存与查看快捷键)
    expect(keyLabels('canvas')).toEqual([
      'V',
      'H',
      'Space',
      'Ctrl+滚轮',
      'Shift+点击',
      'Alt',
      'Ctrl+A',
      '方向键',
      'Shift+方向键',
      'Ctrl+C',
      'Ctrl+V',
      'Ctrl+D',
      'Delete',
      'Esc',
    ])
    expect(keyLabels('global')).toEqual([
      'Ctrl+Z',
      'Ctrl+Shift+Z',
      'Ctrl+K',
      'Ctrl+,',
      'Ctrl+Shift+F',
      'Ctrl+S',
      '?',
    ])
    expect(keyLabels('agent')).toEqual(['Enter', 'Shift+Enter'])
    expect(actions('canvas')).toHaveLength(SHORTCUT_GROUPS[0]!.rows.length)
    expect(actions('global')).toHaveLength(SHORTCUT_GROUPS[1]!.rows.length)
    expect(actions('agent')).toHaveLength(SHORTCUT_GROUPS[2]!.rows.length)
    // 每条操作说明与按键成对出现,没有只有说明没有按键的行
    for (const groupItem of SHORTCUT_GROUPS) {
      const rows = Array.from(group(groupItem.id).querySelectorAll('tbody tr'))
      expect(rows).toHaveLength(groupItem.rows.length)
      for (const row of rows) {
        expect(row.querySelector('th')?.textContent).not.toBe('')
        expect(row.querySelectorAll('kbd').length).toBeGreaterThan(0)
      }
    }
    expect(dialog().textContent).not.toMatch(/[⌘⇧⌥⌃]/)
    expect(dialog().textContent).toContain('键位按 Windows 显示')
  })

  it('macOS 键位显示 ⌘ / ⇧ / ⌥', () => {
    render(<ShortcutsHelp {...baseProps} platform="mac" />)

    expect(keyLabels('global')).toEqual(['⌘Z', '⇧⌘Z', '⌘K', '⌘,', '⇧⌘F', '⌘S', '?'])
    expect(keyLabels('canvas').slice(0, 7)).toEqual([
      'V',
      'H',
      'Space',
      '⌘滚轮',
      '⇧点击',
      '⌥',
      '⌘A',
    ])
    expect(dialog().textContent).not.toContain('Ctrl')
    expect(dialog().textContent).toContain('键位按 macOS 显示')
  })

  it('未指定平台时读取 navigator 的平台信号', () => {
    stubNavigatorPlatform('Win32', 'Windows')
    const windowsView = render(<ShortcutsHelp {...baseProps} />)
    expect(dialog()).toHaveAttribute('data-keyboard-platform', 'windows')
    expect(keyLabels('global')[0]).toBe('Ctrl+Z')
    windowsView.unmount()

    stubNavigatorPlatform('MacIntel', 'macOS')
    render(<ShortcutsHelp {...baseProps} />)
    expect(dialog()).toHaveAttribute('data-keyboard-platform', 'mac')
    expect(keyLabels('global')[2]).toBe('⌘K')
  })

  it('保留模态弹窗语义:role=dialog、aria-modal 与标题关联', () => {
    render(<ShortcutsHelp {...baseProps} platform="windows" />)

    const node = screen.getByRole('dialog', { name: '键盘快捷键' })
    expect(node).toHaveAttribute('aria-modal', 'true')
    expect(node).toHaveAttribute('aria-labelledby', 'test-shortcuts-title')
    expect(node).toHaveAttribute('aria-describedby', 'test-shortcuts-title-platform')
    expect(node).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('button', { name: '关闭快捷键帮助' })).toBe(closeButton())
    // 遮罩只是 role=presentation 的背景层,不可聚焦
    const backdrop = node.closest('.shortcuts-backdrop')!
    expect(backdrop).toHaveAttribute('role', 'presentation')
    expect(backdrop.hasAttribute('tabindex')).toBe(false)
  })

  it('打开期间弹窗以外的同层节点被标记为 inert,卸载后清除', () => {
    const { container, unmount } = render(
      <>
        <button type="button">背景按钮甲</button>
        <button type="button">背景按钮乙</button>
        <ShortcutsHelp {...baseProps} platform="windows" />
      </>,
    )
    const [first, second, backdrop] = Array.from(container.children)

    expect(first).toHaveAttribute('inert')
    expect(second).toHaveAttribute('inert')
    expect(backdrop).not.toHaveAttribute('inert')

    unmount()

    expect(first).not.toHaveAttribute('inert')
    expect(second).not.toHaveAttribute('inert')
  })

  it('打开后焦点落在面板容器上,Tab 与 Shift+Tab 只在面板内循环', () => {
    render(<ShortcutsHelp {...baseProps} platform="windows" />)

    expect(dialog()).toHaveFocus()
    fireEvent.keyDown(dialog(), { key: 'Tab' })
    expect(closeButton()).toHaveFocus()
    fireEvent.keyDown(closeButton(), { key: 'Tab' })
    expect(screen.getByRole('searchbox')).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Tab', shiftKey: true })
    expect(closeButton()).toHaveFocus()

    // 焦点回到面板容器(例如脚本移入)后,反向遍历仍落在面板内
    dialog().focus()
    fireEvent.keyDown(dialog(), { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('searchbox')).toHaveFocus()

    // 事件目标落到页面主体时(例如点击遮罩后)同样留在面板内
    blurToBody()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(closeButton()).toHaveFocus()
    blurToBody()
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('searchbox')).toHaveFocus()
  })

  it('按 Esc 关闭面板,且不会连带触发挂在 window 上的其它 Esc 监听', () => {
    const onClose = vi.fn()
    const lowerLayerEscape = vi.fn()
    window.addEventListener('keydown', lowerLayerEscape)
    try {
      render(<ShortcutsHelp {...baseProps} onClose={onClose} platform="windows" />)

      const event = fireEvent.keyDown(dialog(), { key: 'Escape' })

      // fireEvent 返回的是 dispatchEvent 的结果:false 表示默认行为已被阻止
      expect(event).toBe(false)
      // 关闭动作被调用一次,其它 Esc 监听没有收到这个事件
      expect(onClose).toHaveBeenCalledTimes(1)
      expect(lowerLayerEscape).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', lowerLayerEscape)
    }
  })

  it('再按一次 ? 关闭面板', () => {
    const onClose = vi.fn()
    render(<ShortcutsHelp {...baseProps} onClose={onClose} platform="windows" />)

    fireEvent.keyDown(dialog(), { key: '?' })

    expect(onClose).toHaveBeenCalledTimes(1)
    // 其它按键不关闭
    fireEvent.keyDown(dialog(), { key: 'a' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('点击关闭按钮或遮罩空白处关闭面板,点击面板内部不关闭', () => {
    const onClose = vi.fn()
    const { container } = render(<ShortcutsHelp {...baseProps} onClose={onClose} />)
    const backdrop = container.querySelector('.shortcuts-backdrop')!

    fireEvent.click(dialog())
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(closeButton())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('关闭后焦点归还给打开前的焦点元素', () => {
    const trigger = document.createElement('button')
    trigger.textContent = '帮助按钮'
    document.body.appendChild(trigger)
    trigger.focus()

    const view = render(<ShortcutsHelp {...baseProps} />)
    expect(dialog()).toHaveFocus()

    view.unmount()

    expect(trigger).toHaveFocus()
    trigger.remove()
    expect(document.activeElement).toBe(document.body)
  })

  it('打开前的焦点元素已随浮层卸载时,焦点归还给调用方指定的帮助入口按钮', () => {
    const fallbackRef = { current: null as HTMLButtonElement | null }
    const setFallbackRef = (node: HTMLButtonElement | null) => {
      fallbackRef.current = node
    }
    // 命令面板的输入框与帮助面板在同一提交里卸载 / 挂载
    const renderApp = (paletteOpen: boolean, helpOpen: boolean) => (
      <>
        {paletteOpen && (
          <div role="dialog" aria-modal="true">
            <input aria-label="搜索命令" />
          </div>
        )}
        <button type="button" ref={setFallbackRef}>
          帮助入口
        </button>
        {helpOpen && <ShortcutsHelp {...baseProps} returnFocusTo={() => fallbackRef.current} />}
      </>
    )

    const view = render(renderApp(true, false))
    const paletteInput = screen.getByLabelText('搜索命令')
    paletteInput.focus()
    expect(paletteInput).toHaveFocus()

    view.rerender(renderApp(false, true))
    expect(document.body.contains(paletteInput)).toBe(false)
    expect(dialog()).toHaveFocus()

    view.rerender(renderApp(false, false))

    expect(fallbackRef.current).toHaveFocus()
  })

  it('焦点被移到面板之外时立即拉回面板', () => {
    render(
      <>
        <button type="button">背景按钮</button>
        <ShortcutsHelp {...baseProps} />
      </>,
    )

    screen.getByRole('button', { name: '背景按钮' }).focus()

    expect(document.activeElement).toBe(dialog())
  })

  it('两层叠加时只有上层响应 Esc,上层关闭后下层才接管', () => {
    const lowerClose = vi.fn()
    const upperClose = vi.fn()
    const view = render(
      <>
        <ShortcutsHelp {...baseProps} onClose={lowerClose} platform="windows" />
        <ShortcutsHelp
          {...baseProps}
          titleId="upper-shortcuts-title"
          onClose={upperClose}
          platform="windows"
        />
      </>,
    )
    const [lowerDialog, upperDialog] = screen.getAllByTestId('shortcuts-help-dialog')
    expect(upperDialog).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(upperClose).toHaveBeenCalledTimes(1)
    expect(lowerClose).not.toHaveBeenCalled()

    view.rerender(<ShortcutsHelp {...baseProps} onClose={lowerClose} platform="windows" />)
    expect(document.activeElement).toBe(lowerDialog)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(lowerClose).toHaveBeenCalledTimes(1)
  })

  it('StrictMode 重复挂载后仍只保留一层,焦点与 inert 标记正确', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const view = render(
      <StrictMode>
        <button type="button">背景按钮</button>
        <ShortcutsHelp {...baseProps} platform="windows" />
      </StrictMode>,
    )

    expect(dialog()).toHaveFocus()
    expect(screen.getByRole('button', { name: '背景按钮' })).toHaveAttribute('inert')
    expect(document.querySelectorAll('.shortcuts-backdrop')).toHaveLength(1)

    fireEvent.keyDown(dialog(), { key: 'Tab' })
    expect(closeButton()).toHaveFocus()

    view.unmount()

    expect(trigger).toHaveFocus()
    expect(document.querySelectorAll('[inert]')).toHaveLength(0)
    trigger.remove()
  })
})
