import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '@lib/utils'

export const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[12px] font-medium leading-tight whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-[var(--ac-line)] bg-[var(--ac-panel-2)] text-[var(--ac-muted)]',
        accent: 'border-transparent bg-[var(--ac-accent-soft)] text-[var(--ac-text)]',
        ai: 'border-transparent bg-[var(--ac-ai-soft)] text-[var(--ac-ai)]',
        success: 'border-transparent bg-[var(--success-soft)] text-[var(--success)]',
        warning: 'border-transparent bg-[var(--warning-soft)] text-[var(--warning)]',
        danger: 'border-transparent bg-[var(--danger-soft)] text-[var(--danger)]',
        outline: 'border-[var(--ac-line-strong)] bg-transparent text-[var(--ac-text)]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

/** Linear 风格状态徽标 */
export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}
