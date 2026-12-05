/**
 * 公共确认弹窗(issue #144)组件级测试:
 * 1) 打开后焦点落在「取消」,ARIA 语义与标题关联保持不变;
 * 2) Tab / Shift+Tab 只在弹窗内循环,焦点落回页面主体后也能拉回;
 * 3) Esc 关闭且不执行确认动作,并且只关闭最上层;
 * 4) 关闭后焦点归还给打开前的焦点元素,该元素已卸载时归还给指定的入口按钮;
 * 5) 打开期间弹窗以外的同层节点被标记 inert,关闭后清除。
 */

import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConfirmDialog, type ConfirmDialogProps } from '../ConfirmDialog'

const baseProps: ConfirmDialogProps = {
  titleId: 'test-confirm-title',
  title: '删除这条连线？',
  confirmLabel: '删除',
  onConfirm: () => undefined,
  onCancel: () => undefined,
  testId: 'test-confirm-dialog',
  confirmTestId: 'test-confirm-confirm',
  cancelTestId: 'test-confirm-cancel',
}

function cancelButton(): HTMLButtonElement {
  return screen.getByTestId('test-confirm-cancel')
}
function confirmButton(): HTMLButtonElement {
  return screen.getByTestId('test-confirm-confirm')
}

/** 模拟点击遮罩空白处:焦点离开弹窗回到页面主体(不触发 focusin) */
function blurToBody(): void {
  ;(document.activeElement as HTMLElement | null)?.blur()
  expect(document.activeElement).toBe(document.body)
}

afterEach(() => {
  cleanup()
})

describe('ConfirmDialog', () => {
  it('打开后焦点落在「取消」按钮,保留 dialog / aria-modal 语义与标题关联', () => {
    const { container } = render(
      <>
        <button type="button">背景按钮</button>
        <ConfirmDialog {...baseProps} onCancel={() => undefined}>
          <p>说明文字</p>
        </ConfirmDialog>
      </>,
    )

    const dialog = screen.getByRole('dialog', { name: '删除这条连线？' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('aria-labelledby', 'test-confirm-title')
    expect(dialog.querySelector('h2')?.textContent).toBe('删除这条连线？')
    expect(dialog.textContent).toContain('说明文字')
    expect(cancelButton()).toHaveFocus()
    expect(cancelButton().textContent).toBe('取消')
    expect(confirmButton().textContent).toBe('删除')

    // 遮罩只是 role=presentation 的背景层,不可聚焦,不会被当成焦点目标
    const backdrop = container.querySelector('.confirm-backdrop')!
    expect(backdrop).toHaveAttribute('role', 'presentation')
    expect(backdrop.hasAttribute('tabindex')).toBe(false)
  })

  it('打开期间弹窗以外的同层节点被标记为 inert,卸载后清除', () => {
    const { container, unmount } = render(
      <>
        <button type="button">背景按钮甲</button>
        <button type="button">背景按钮乙</button>
        <ConfirmDialog {...baseProps} />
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

  it('Tab 与 Shift+Tab 只在弹窗内循环,焦点不会离开弹窗', () => {
    render(
      <>
        <button type="button">背景按钮甲</button>
        <ConfirmDialog {...baseProps} />
        <button type="button">背景按钮乙</button>
      </>,
    )

    expect(cancelButton()).toHaveFocus()
    fireEvent.keyDown(cancelButton(), { key: 'Tab' })
    expect(confirmButton()).toHaveFocus()
    fireEvent.keyDown(confirmButton(), { key: 'Tab' })
    expect(cancelButton()).toHaveFocus()

    fireEvent.keyDown(cancelButton(), { key: 'Tab', shiftKey: true })
    expect(confirmButton()).toHaveFocus()
    fireEvent.keyDown(confirmButton(), { key: 'Tab', shiftKey: true })
    expect(cancelButton()).toHaveFocus()

    // 事件目标落到页面主体时(例如点击遮罩后)同样在弹窗内循环
    blurToBody()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(cancelButton()).toHaveFocus()
    blurToBody()
    fireEvent.keyDown(document.body, { key: 'Tab', shiftKey: true })
    expect(confirmButton()).toHaveFocus()
  })

  it('按 Esc 触发取消且不执行确认动作,并且不会连带触发挂在 window 上的其它 Esc 监听', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const lowerLayerEscape = vi.fn()
    window.addEventListener('keydown', lowerLayerEscape)
    try {
      render(<ConfirmDialog {...baseProps} onConfirm={onConfirm} onCancel={onCancel} />)

      fireEvent.keyDown(cancelButton(), { key: 'Escape' })

      expect(onCancel).toHaveBeenCalledTimes(1)
      expect(onConfirm).not.toHaveBeenCalled()
      expect(lowerLayerEscape).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', lowerLayerEscape)
    }
  })

  it('点击取消与确认分别触发对应回调', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<ConfirmDialog {...baseProps} onConfirm={onConfirm} onCancel={onCancel} />)

    fireEvent.click(cancelButton())
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.click(confirmButton())
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('关闭后焦点归还给打开前的焦点元素', () => {
    const trigger = document.createElement('button')
    trigger.textContent = '触发按钮'
    document.body.appendChild(trigger)
    trigger.focus()

    const view = render(<ConfirmDialog {...baseProps} />)
    expect(cancelButton()).toHaveFocus()

    view.unmount()

    expect(trigger).toHaveFocus()
    trigger.remove()
    expect(document.activeElement).toBe(document.body)
  })

  it('打开前的焦点元素已随浮层卸载时,焦点归还给调用方指定的入口按钮', () => {
    const fallbackRef = { current: null as HTMLButtonElement | null }
    const setFallbackRef = (node: HTMLButtonElement | null) => {
      fallbackRef.current = node
    }
    // 入口按钮位置固定;菜单项随菜单开关出现 / 消失,弹窗打开时菜单关闭
    const renderApp = (menuOpen: boolean, dialogOpen: boolean) => (
      <>
        {dialogOpen && <ConfirmDialog {...baseProps} returnFocusTo={() => fallbackRef.current} />}
        <button type="button" ref={setFallbackRef}>
          菜单入口
        </button>
        {menuOpen && (
          <div role="menu">
            <button type="button" id="menu-item">
              菜单项
            </button>
          </div>
        )}
      </>
    )

    const view = render(renderApp(true, false))
    const menuItem = document.getElementById('menu-item')!
    menuItem.focus()
    expect(menuItem).toHaveFocus()

    // 菜单项与弹窗在同一提交里卸载 / 挂载
    view.rerender(renderApp(false, true))
    expect(document.body.contains(menuItem)).toBe(false)
    expect(cancelButton()).toHaveFocus()

    view.rerender(renderApp(false, false))

    expect(fallbackRef.current).toHaveFocus()
  })

  it('打开前的焦点元素仍可用时优先归还给它,而不是回落目标', () => {
    const trigger = document.createElement('button')
    const fallback = document.createElement('button')
    document.body.append(trigger, fallback)
    trigger.focus()

    const view = render(<ConfirmDialog {...baseProps} returnFocusTo={() => fallback} />)
    view.unmount()

    expect(trigger).toHaveFocus()
    trigger.remove()
    fallback.remove()
  })

  it('焦点被移到弹窗之外时立即拉回弹窗', () => {
    render(
      <>
        <button type="button">背景按钮</button>
        <ConfirmDialog {...baseProps} />
      </>,
    )
    const background = screen.getByRole('button', { name: '背景按钮' })

    background.focus()

    expect(document.activeElement).toBe(cancelButton())
  })

  it('两层叠加时只有上层响应 Esc,上层关闭后下层才接管', () => {
    const lowerCancel = vi.fn()
    const upperCancel = vi.fn()
    const view = render(
      <>
        <ConfirmDialog
          {...baseProps}
          testId="lower-dialog"
          confirmTestId="lower-confirm"
          cancelTestId="lower-cancel"
          onCancel={lowerCancel}
        />
        <ConfirmDialog
          {...baseProps}
          testId="upper-dialog"
          confirmTestId="upper-confirm"
          cancelTestId="upper-cancel"
          onCancel={upperCancel}
        />
      </>,
    )

    expect(screen.getByTestId('upper-cancel')).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(upperCancel).toHaveBeenCalledTimes(1)
    expect(lowerCancel).not.toHaveBeenCalled()

    view.rerender(
      <ConfirmDialog
        {...baseProps}
        testId="lower-dialog"
        confirmTestId="lower-confirm"
        cancelTestId="lower-cancel"
        onCancel={lowerCancel}
      />,
    )
    expect(screen.getByTestId('lower-cancel')).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(lowerCancel).toHaveBeenCalledTimes(1)
  })

  it('StrictMode 重复挂载后仍只保留一层,焦点与 inert 标记正确', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const view = render(
      <StrictMode>
        <button type="button">背景按钮</button>
        <ConfirmDialog {...baseProps} />
      </StrictMode>,
    )

    expect(cancelButton()).toHaveFocus()
    expect(screen.getByRole('button', { name: '背景按钮' })).toHaveAttribute('inert')
    expect(document.querySelectorAll('.confirm-backdrop')).toHaveLength(1)

    fireEvent.keyDown(cancelButton(), { key: 'Tab', shiftKey: true })
    expect(confirmButton()).toHaveFocus()

    view.unmount()

    expect(trigger).toHaveFocus()
    trigger.remove()
  })
})
