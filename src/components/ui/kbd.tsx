import type { HTMLAttributes } from 'react'
import { cn } from '@lib/utils'

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  readonly unstyled?: boolean
}

/** 快捷键键帽原语；传入 unstyled 时由外部 className 接管样式 */
export function Kbd({ className, unstyled = false, ...props }: KbdProps) {
  return (
    <kbd
      className={cn(
        !unstyled &&
          'inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-[4px] border border-[var(--ac-line-strong)] bg-[var(--ac-panel-2)] font-mono text-[12px] font-medium leading-none text-[var(--ac-muted)] tabular-nums shrink-0',
        className,
      )}
      {...props}
    />
  )
}
