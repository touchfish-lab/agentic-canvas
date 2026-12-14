import { Popover as RadixPopover } from 'radix-ui'
import type { ComponentPropsWithoutRef, Ref } from 'react'
import { cn } from '@lib/utils'

/** 基于 Radix UI Popover 的 Linear 弹层原语（纯不透明表面） */
export const Popover = RadixPopover.Root
export const PopoverTrigger = RadixPopover.Trigger
export const PopoverAnchor = RadixPopover.Anchor
export const PopoverClose = RadixPopover.Close

export interface PopoverContentProps extends ComponentPropsWithoutRef<typeof RadixPopover.Content> {
  readonly ref?: Ref<HTMLDivElement>
  readonly portal?: boolean
}

export function PopoverContent({
  className,
  align = 'end',
  sideOffset = 6,
  portal = false,
  ref,
  ...props
}: PopoverContentProps) {
  const content = (
    <RadixPopover.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        'z-50 rounded-[8px] border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] p-2 text-[var(--ac-text)] shadow-[var(--ac-shadow)] outline-none',
        className,
        'overlay-surface motion-reduce:transition-none motion-reduce:animate-none',
      )}
      {...props}
    />
  )
  return portal ? <RadixPopover.Portal>{content}</RadixPopover.Portal> : content
}
