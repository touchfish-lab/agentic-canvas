import { useComposedRefs } from '@radix-ui/react-compose-refs'
import { animate } from 'motion/mini'
import { Dialog as RadixDialog } from 'radix-ui'
import type {
  ComponentPropsWithoutRef,
  HTMLAttributes,
  MouseEventHandler,
  ReactNode,
  Ref,
} from 'react'
import { playOnMount } from '@lib/motion'
import { cn } from '@lib/utils'

/** 基于 Radix UI Dialog 的 Linear 模态弹窗原语（纯不透明表面 + 实体遮罩） */
export const Dialog = RadixDialog.Root
export const DialogTrigger = RadixDialog.Trigger
export const DialogClose = RadixDialog.Close

// 只在节点挂载时播放一次（StrictMode 与 ref 重绑不重播），关闭时交给 Radix 立即释放焦点。
function enterDialog(element: HTMLDivElement | null, surface: boolean) {
  return playOnMount(element, (node) => {
    const animation = animate(
      node,
      surface ? { opacity: [0, 1], scale: [0.97, 1] } : { opacity: [0, 1] },
      { duration: 0.15, ease: [0.22, 1, 0.36, 1] },
    )
    return () => animation.cancel()
  })
}

const enterBackdrop = (element: HTMLDivElement | null) => enterDialog(element, false)
const enterSurface = (element: HTMLDivElement | null) => enterDialog(element, true)

export interface DialogBackdropProps extends HTMLAttributes<HTMLDivElement> {
  readonly ref?: Ref<HTMLDivElement>
  readonly onBackdropClick?: MouseEventHandler<HTMLDivElement>
  readonly unstyled?: boolean
}

export function DialogBackdrop({
  className,
  onBackdropClick,
  onClick,
  unstyled = false,
  ref,
  ...props
}: DialogBackdropProps) {
  return (
    <div
      ref={useComposedRefs(ref, enterBackdrop)}
      role="presentation"
      className={cn(
        !unstyled && 'fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4',
        className,
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) onBackdropClick?.(event)
        onClick?.(event)
      }}
      {...props}
    />
  )
}

export interface DialogContentProps extends ComponentPropsWithoutRef<typeof RadixDialog.Content> {
  readonly ref?: Ref<HTMLDivElement>
  readonly children?: ReactNode
  readonly unstyled?: boolean
}

export function DialogContent({
  className,
  unstyled = false,
  ref,
  children,
  ...props
}: DialogContentProps) {
  return (
    <RadixDialog.Content
      ref={useComposedRefs(ref, enterSurface)}
      aria-modal="true"
      className={cn(
        !unstyled &&
          'relative w-full rounded-[10px] border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] text-[var(--ac-text)] shadow-[var(--ac-shadow)] outline-none',
        className,
      )}
      {...props}
    >
      {children}
    </RadixDialog.Content>
  )
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1', className)} {...props} />
}

export interface DialogFooterProps extends HTMLAttributes<HTMLDivElement> {
  readonly unstyled?: boolean
}

export function DialogFooter({ className, unstyled = false, ...props }: DialogFooterProps) {
  return (
    <div className={cn(!unstyled && 'flex items-center justify-end gap-2', className)} {...props} />
  )
}

export interface DialogTitleProps extends ComponentPropsWithoutRef<typeof RadixDialog.Title> {
  readonly ref?: Ref<HTMLHeadingElement>
  readonly unstyled?: boolean
}

export function DialogTitle({ className, unstyled = false, ref, ...props }: DialogTitleProps) {
  return (
    <RadixDialog.Title
      ref={ref}
      className={cn(
        !unstyled && 'text-[16px] font-semibold leading-snug text-[var(--ac-text)]',
        className,
      )}
      {...props}
    />
  )
}

export interface DialogDescriptionProps extends ComponentPropsWithoutRef<
  typeof RadixDialog.Description
> {
  readonly ref?: Ref<HTMLParagraphElement>
  readonly unstyled?: boolean
}

export function DialogDescription({
  className,
  unstyled = false,
  ref,
  ...props
}: DialogDescriptionProps) {
  return (
    <RadixDialog.Description
      ref={ref}
      className={cn(!unstyled && 'text-[14px] leading-relaxed text-[var(--ac-muted)]', className)}
      {...props}
    />
  )
}
