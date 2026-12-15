import { Tooltip as RadixTooltip } from 'radix-ui'
import { createContext, useContext, type ComponentPropsWithoutRef, type Ref } from 'react'
import { cn } from '@lib/utils'

const HasTooltipProviderContext = createContext(false)

/** 基于 Radix UI Tooltip 的 Linear 悬停提示原语（纯不透明表面，无模糊） */
export function TooltipProvider({
  children,
  ...props
}: ComponentPropsWithoutRef<typeof RadixTooltip.Provider>) {
  return (
    <HasTooltipProviderContext.Provider value={true}>
      <RadixTooltip.Provider {...props}>{children}</RadixTooltip.Provider>
    </HasTooltipProviderContext.Provider>
  )
}

export function Tooltip({
  children,
  ...props
}: ComponentPropsWithoutRef<typeof RadixTooltip.Root>) {
  const hasProvider = useContext(HasTooltipProviderContext)
  if (!hasProvider) {
    return (
      <RadixTooltip.Provider delayDuration={350}>
        <RadixTooltip.Root {...props}>{children}</RadixTooltip.Root>
      </RadixTooltip.Provider>
    )
  }
  return <RadixTooltip.Root {...props}>{children}</RadixTooltip.Root>
}

export const TooltipTrigger = RadixTooltip.Trigger

export interface TooltipContentProps extends ComponentPropsWithoutRef<typeof RadixTooltip.Content> {
  readonly ref?: Ref<HTMLDivElement>
}

export function TooltipContent({ className, sideOffset = 6, ref, ...props }: TooltipContentProps) {
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-50 overflow-hidden rounded-[6px] border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] px-2 py-1 text-[12px] font-medium text-[var(--ac-text)] shadow-[var(--ac-shadow)] select-none',
          className,
          'overlay-surface motion-reduce:transition-none motion-reduce:animate-none',
        )}
        {...props}
      />
    </RadixTooltip.Portal>
  )
}
