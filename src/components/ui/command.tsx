import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  Ref,
} from 'react'
import { cn } from '@lib/utils'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from './dialog'

export interface CommandDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly backdropRef?: Ref<HTMLDivElement>
  readonly contentRef?: Ref<HTMLDivElement>
  readonly title?: string
  readonly ariaLabel?: string
  readonly testId?: string
  readonly backdropClassName?: string
  readonly contentClassName?: string
  readonly children: ReactNode
}

/** Linear 风格全局命令面板对话框容器 */
export function CommandDialog({
  open,
  onOpenChange,
  backdropRef,
  contentRef,
  title = '全局命令面板',
  ariaLabel = '全局命令面板',
  testId = 'command-palette',
  backdropClassName,
  contentClassName,
  children,
}: CommandDialogProps) {
  return (
    <Dialog open={open} modal={false} onOpenChange={onOpenChange}>
      <DialogBackdrop
        unstyled
        ref={backdropRef}
        className={cn('command-backdrop', backdropClassName)}
        onBackdropClick={() => onOpenChange(false)}
      >
        <DialogContent
          unstyled
          ref={contentRef}
          aria-label={ariaLabel}
          data-testid={testId}
          tabIndex={-1}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) {
              event.preventDefault()
              return
            }
            event.preventDefault()
            onOpenChange(false)
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className={cn('command-dialog', contentClassName)}
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          {children}
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  )
}

export function Command({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col overflow-hidden', className)} {...props} />
}

export interface CommandInputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly ref?: Ref<HTMLInputElement>
  readonly leadingIcon?: ReactNode
  readonly trailingSlot?: ReactNode
  readonly rowClassName?: string
}

export function CommandInput({
  className,
  rowClassName,
  leadingIcon,
  trailingSlot,
  ref,
  ...props
}: CommandInputProps) {
  return (
    <div className={cn('command-search-row', rowClassName)}>
      {leadingIcon}
      <input ref={ref} className={cn('command-input', className)} {...props} />
      {trailingSlot}
    </div>
  )
}

export interface CommandListProps extends HTMLAttributes<HTMLDivElement> {
  readonly ref?: Ref<HTMLDivElement>
}

export function CommandList({ className, ref, ...props }: CommandListProps) {
  return <div ref={ref} className={cn('command-list', className)} {...props} />
}

export function CommandEmpty({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('command-empty', className)} {...props} />
}

export interface CommandItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly ref?: Ref<HTMLButtonElement>
  readonly selected?: boolean
}

export function CommandItem({
  className,
  selected = false,
  type = 'button',
  ref,
  ...props
}: CommandItemProps) {
  return (
    <button
      ref={ref}
      type={type}
      role="option"
      aria-selected={selected}
      className={cn('command-item', selected && 'active', className)}
      {...props}
    />
  )
}

export function CommandShortcut({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <kbd className={cn('command-item-shortcut', className)} {...props} />
}
