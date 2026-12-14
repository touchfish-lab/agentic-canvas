/**
 * 公共确认弹窗(issue #144):基于 Radix Dialog + modalGuard 模态层守卫的破坏性操作二次确认。
 *
 * - 打开后焦点落在「取消」,Tab / Shift+Tab 只在弹窗内循环;
 * - Esc 关闭且不执行任何动作,关闭后焦点归还给触发按钮;
 * - 打开期间登记为模态层,弹窗以外的界面被标记为 inert(不可聚焦、不可点击)。
 */

import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Button } from '@components/ui/button'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@components/ui/dialog'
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
   * 打开前的焦点元素已不在文档中时的焦点归还目标;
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
  event.stopPropagation()
  if (tabbables.length === 0) {
    dialog.focus()
    return
  }
  const activeIndex = tabbables.findIndex((element) => element === document.activeElement)
  const nextIndex =
    activeIndex < 0
      ? event.shiftKey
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
  const latestRef = useRef({ onCancel, returnFocusTo })
  useLayoutEffect(() => {
    latestRef.current = { onCancel, returnFocusTo }
  })

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    const previouslyFocused = document.activeElement
    const unregister = registerModalLayer(backdrop)
    focusInsideDialog(dialog, cancelButtonRef.current)

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.key === 'Escape') {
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
      focusInsideDialog(dialog, cancelButtonRef.current)
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      unregister()
      const fallback = latestRef.current.returnFocusTo?.() ?? null
      const target = canReceiveFocus(previouslyFocused) ? previouslyFocused : fallback
      if (canReceiveFocus(target)) target.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  return (
    <Dialog open modal={false} onOpenChange={(open) => !open && onCancel()}>
      <DialogBackdrop unstyled ref={backdropRef} className="confirm-backdrop">
        <DialogContent
          unstyled
          ref={dialogRef}
          className="confirm-dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-testid={testId}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogTitle unstyled id={titleId}>
            {title}
          </DialogTitle>
          {children}
          <DialogFooter unstyled className="confirm-actions">
            <Button
              unstyled
              ref={cancelButtonRef}
              type="button"
              className="confirm-cancel"
              data-testid={cancelTestId}
              onClick={onCancel}
            >
              {cancelLabel}
            </Button>
            <Button
              unstyled
              type="button"
              className="confirm-danger"
              data-testid={confirmTestId}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  )
}

/** 编辑弹窗独立管理焦点，保留子菜单先处理 Escape 的机会。 */
export function EditorFocusScope({
  children,
  onClose,
  initialFocus,
}: {
  children: ReactNode
  onClose: () => void
  initialFocus?: string
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const latest = useRef(onClose)
  useLayoutEffect(() => {
    latest.current = onClose
  })
  useLayoutEffect(() => {
    const layer = layerRef.current
    const dialog = layer?.closest<HTMLDivElement>('[role="dialog"]')
    if (!layer || !dialog) return
    const previous = document.activeElement
    const unregister = registerModalLayer(layer)
    const focus = () =>
      (initialFocus ? (dialog.querySelector<HTMLElement>(initialFocus) ?? dialog) : dialog).focus({
        preventScroll: true,
      })
    focus()
    const key = (event: KeyboardEvent) => {
      if (
        !isTopModalLayer(layer) ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      )
        return
      if (event.key === 'Tab') moveFocusWithinDialog(event, dialog)
      if (event.key === 'Escape') {
        event.preventDefault()
        latest.current()
      }
    }
    const guard = (event: FocusEvent) => {
      if (isTopModalLayer(layer) && event.target instanceof Node && !dialog.contains(event.target))
        focus()
    }
    window.addEventListener('keydown', key)
    window.addEventListener('focusin', guard)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('focusin', guard)
      unregister()
      if (canReceiveFocus(previous)) previous.focus({ preventScroll: true })
    }
  }, [initialFocus])
  return (
    <div ref={layerRef} style={{ display: 'contents' }}>
      {children}
    </div>
  )
}
