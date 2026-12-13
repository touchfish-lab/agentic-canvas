import { Separator as RadixSeparator } from 'radix-ui'
import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@lib/utils'

export interface SeparatorProps extends ComponentPropsWithoutRef<typeof RadixSeparator.Root> {
  readonly unstyled?: boolean
}

/** 1px 分割线原语；传入 unstyled 时由外部 className 接管样式 */
export function Separator({
  className,
  unstyled = false,
  orientation = 'horizontal',
  decorative = true,
  ...props
}: SeparatorProps) {
  return (
    <RadixSeparator.Root
      decorative={decorative}
      orientation={orientation}
      className={cn(
        !unstyled && 'shrink-0 bg-[var(--ac-line)]',
        !unstyled && (orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px'),
        className,
      )}
      {...props}
    />
  )
}
