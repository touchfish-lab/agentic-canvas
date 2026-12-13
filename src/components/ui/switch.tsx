import { Switch as RadixSwitch } from 'radix-ui'
import type { ComponentPropsWithoutRef, Ref } from 'react'
import { cn } from '@lib/utils'

export interface SwitchProps extends ComponentPropsWithoutRef<typeof RadixSwitch.Root> {
  readonly ref?: Ref<HTMLButtonElement>
  readonly unstyled?: boolean
}

/** 基于 Radix UI Switch 的开关控件；设置 unstyled 时由外层 className 接管样式 */
export function Switch({ className, unstyled = false, ref, ...props }: SwitchProps) {
  return (
    <RadixSwitch.Root
      ref={ref}
      className={cn(
        !unstyled &&
          'peer inline-flex h-[18px] w-[32px] shrink-0 cursor-pointer items-center rounded-full border border-[var(--ac-line-strong)] bg-[var(--ac-panel-2)] p-[2px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ac-accent)] disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-[var(--ac-accent)] data-[state=checked]:bg-[var(--ac-accent)]',
        className,
      )}
      {...props}
    >
      <RadixSwitch.Thumb
        data-slot="switch-thumb"
        className={cn(
          !unstyled &&
            'pointer-events-none block h-[12px] w-[12px] rounded-full bg-[var(--ac-muted)] shadow-xs transition-[transform,background-color] duration-150 translate-x-0 data-[state=checked]:translate-x-[14px] data-[state=checked]:bg-[var(--ac-accent-text)]',
        )}
      />
    </RadixSwitch.Root>
  )
}
