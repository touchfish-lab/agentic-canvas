import { Tabs as RadixTabs } from 'radix-ui'
import type { ComponentPropsWithoutRef, Ref } from 'react'
import { cn } from '@lib/utils'

/** 基于 Radix UI Tabs 的 Linear 标签页原语 */
export const Tabs = RadixTabs.Root

export interface TabsListProps extends ComponentPropsWithoutRef<typeof RadixTabs.List> {
  readonly ref?: Ref<HTMLDivElement>
  readonly unstyled?: boolean
}

export function TabsList({ className, unstyled = false, ref, ...props }: TabsListProps) {
  return (
    <RadixTabs.List
      ref={ref}
      className={cn(
        !unstyled &&
          'inline-flex items-center gap-1 rounded-[7px] border border-[var(--ac-line)] bg-[var(--ac-panel-2)] p-0.5 text-[var(--ac-muted)]',
        className,
      )}
      {...props}
    />
  )
}

export interface TabsTriggerProps extends ComponentPropsWithoutRef<typeof RadixTabs.Trigger> {
  readonly ref?: Ref<HTMLButtonElement>
  readonly unstyled?: boolean
}

export function TabsTrigger({ className, unstyled = false, ref, ...props }: TabsTriggerProps) {
  return (
    <RadixTabs.Trigger
      ref={ref}
      className={cn(
        !unstyled &&
          'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12px] font-medium text-[var(--ac-muted)] transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ac-accent)] disabled:pointer-events-none disabled:opacity-50 hover:text-[var(--ac-text)] data-[state=active]:bg-[var(--ac-elevated)] data-[state=active]:text-[var(--ac-text)] data-[state=active]:shadow-[0_1px_2px_rgba(0,0,0,0.08)] cursor-pointer',
        className,
      )}
      {...props}
    />
  )
}

export interface TabsContentProps extends ComponentPropsWithoutRef<typeof RadixTabs.Content> {
  readonly ref?: Ref<HTMLDivElement>
  readonly unstyled?: boolean
}

export function TabsContent({ className, unstyled = false, ref, ...props }: TabsContentProps) {
  return (
    <RadixTabs.Content
      ref={ref}
      className={cn(!unstyled && 'focus-visible:outline-none', className)}
      {...props}
    />
  )
}
