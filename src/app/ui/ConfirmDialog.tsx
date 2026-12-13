import { GlassButton } from '../../ui/Glass'
/**
 * 公共确认弹窗(issue #144):破坏性操作的二次确认。
 *
 * 由调用方条件渲染,「挂载即打开、卸载即关闭」,组件内统一处理:
 * - 打开后焦点落在「取消」,Tab / Shift+Tab 只在弹窗内循环;
 * - Esc 关闭且不执行任何动作,关闭后焦点归还给触发按钮;
 * - 打开期间登记为模态层,弹窗以外的界面被标记为 inert(不可聚焦、不可点击)。
 *
 * DOM 结构、类名与按钮文案保持不变:主题样式选择器与既有 E2E 都依赖它们。
 */

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  canReceiveFocus,
  getTabbableElements,
  isTopModalLayer,
  registerModalLayer,
  syncModalLayerInert,
} from '../../canvas/interactions/modalGuard'

export interface ConfirmDialogProps {
  /** 弹窗标题,渲染为 h2 */
  readonly title: string
  /** 标题节点 id,供 aria-labelledby 引用 */
  readonly titleId: string
  /** 标题下的说明与统计内容 */
  readonly children?: ReactNode
  /** 确认按钮文案 */
  readonly confirmLabel: string
  /** 取消按钮文案,缺省「取消」 */
  readonly cancelLabel?: string
  /** 点击确认:执行业务动作;是否关闭弹窗由调用方的状态决定 */
  readonly onConfirm: () => void
  /** 取消 / Esc:关闭弹窗,不执行任何动作 */
  readonly onCancel: () => void
  /**
   * 打开前的焦点元素已不在文档中时(例如触发它的菜单项随菜单一起卸载)的焦点归还目标;
   * 打开前的焦点元素仍可用时优先归还给它
   */
  readonly returnFocusTo?: () => HTMLElement | null
  /** 弹窗节点的 data-testid */
  readonly testId?: string
  /** 确认按钮的 data-testid */
  readonly confirmTestId?: string
  /** 取消按钮的 data-testid */
  readonly cancelTestId?: string
}

/** 把焦点移入弹窗:缺省落在「取消」,没有可聚焦按钮时退到弹窗容器 */
function focusInsideDialog(dialog: HTMLDivElement, cancelButton: HTMLButtonElement | null): void {
  if (cancelButton !== null) cancelButton.focus()
  else dialog.focus()
}

/** 在弹窗内按 Tab / Shift+Tab 移动焦点:始终循环,不交给浏览器默认行为,避免焦点离开弹窗 */
function moveFocusWithinDialog(event: KeyboardEvent, dialog: HTMLDivElement): void {
  const tabbables = getTabbableElements(dialog)
  event.preventDefault()
  if (tabbables.length === 0) {
    dialog.focus()
    return
  }
  const activeIndex = tabbables.findIndex((element) => element === document.activeElement)
  const nextIndex =
    activeIndex < 0
      ? // 焦点不在弹窗的可聚焦元素上(例如点击了遮罩空白处):正向从首个、反向从末个开始
        event.shiftKey
        ? tabbables.length - 1
        : 0
      : (activeIndex + (event.shiftKey ? -1 : 1) + tabbables.length) % tabbables.length
  tabbables[nextIndex]?.focus()
}

export function ConfirmDialog({
  title,
  titleId,
  children,
  confirmLabel,
  cancelLabel = '取消',
  onConfirm,
  onCancel,
  returnFocusTo,
  testId,
  confirmTestId,
  cancelTestId,
}: ConfirmDialogProps) {
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  // 回调与归还目标每次渲染后同步到 ref:模态生命周期副作用只执行一次,不随父组件重渲染而重置
  const latestRef = useRef({ onCancel, returnFocusTo })
  useLayoutEffect(() => {
    latestRef.current = { onCancel, returnFocusTo }
  })

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    // 先记录打开前的焦点(此时焦点仍在触发按钮上),再把其余界面置为 inert 并移入焦点
    const previouslyFocused = document.activeElement
    const unregister = registerModalLayer(backdrop)
    focusInsideDialog(dialog, cancelButtonRef.current)

    const onKeyDown = (event: KeyboardEvent) => {
      // 叠加多个模态层时只有栈顶响应,避免下层弹窗抢先关闭
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.key === 'Escape') {
        // 只关闭最上层:阻止传播,免得压在下面的设置抽屉等浮层自己的 Esc 监听一并触发
        event.preventDefault()
        event.stopPropagation()
        latestRef.current.onCancel()
        return
      }
      if (event.key === 'Tab') moveFocusWithinDialog(event, dialog)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!isTopModalLayer(backdrop)) return
      const target = event.target
      if (target instanceof Node && dialog.contains(target)) return
      // 焦点被移到弹窗之外时立即拉回(不依赖浏览器对 inert 的实现)
      focusInsideDialog(dialog, cancelButtonRef.current)
    }

    // 按键与焦点事件统一在 window 捕获阶段监听:焦点落回 body 时事件不会经过弹窗元素
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      // 先清除 inert 标记再归还焦点:inert 子树内的元素无法被聚焦
      unregister()
      // 打开前的焦点元素仍可用时归还给它;否则(触发它的菜单项已卸载)回到调用方指定的入口按钮
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const target = canReceiveFocus(previouslyFocused) ? previouslyFocused : fallback
      if (canReceiveFocus(target)) target.focus({ preventScroll: true })
    }
  }, [])

  // 弹窗每次重渲染后重算 inert 标记,兜住打开期间才挂载的同层节点
  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  return (
    <div ref={backdropRef} className="confirm-backdrop" role="presentation">
      <div
        ref={dialogRef}
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="confirm-actions">
          <GlassButton
            ref={cancelButtonRef}
            type="button"
            className="confirm-cancel"
            data-testid={cancelTestId}
            onClick={onCancel}
          >
            {cancelLabel}
          </GlassButton>
          <GlassButton
            tone="danger"
            type="button"
            className="confirm-danger"
            data-testid={confirmTestId}
            onClick={onConfirm}
          >
            {confirmLabel}
          </GlassButton>
        </div>
      </div>
    </div>
  )
}
