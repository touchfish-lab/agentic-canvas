import { cva, type VariantProps } from 'class-variance-authority'
import type { ButtonHTMLAttributes, Ref } from 'react'
import { cn } from '@lib/utils'

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] font-medium text-[12px] leading-none transition-[background-color,border-color,color,box-shadow,transform,scale,filter] active:enabled:scale-[0.98] motion-reduce:transition-none duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ac-accent)] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--ac-line)] bg-[var(--ac-panel)] text-[var(--ac-text)] hover:border-[var(--ac-line-strong)] hover:bg-[var(--ac-panel-2)]',
        primary:
          'border border-[var(--ac-accent)] bg-[var(--ac-accent)] text-[var(--ac-accent-text)] hover:brightness-105',
        secondary:
          'border border-[var(--ac-line)] bg-[var(--ac-panel-2)] text-[var(--ac-text)] hover:border-[var(--ac-line-strong)] hover:bg-[var(--ac-elevated)]',
        ghost:
          'border border-transparent bg-transparent text-[var(--ac-muted)] hover:bg-[var(--ac-panel-2)] hover:text-[var(--ac-text)]',
        outline:
          'border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] text-[var(--ac-text)] hover:bg-[var(--ac-panel-2)]',
        danger:
          'border border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)] hover:brightness-105',
        subtle:
          'border border-transparent bg-[var(--ac-accent-soft)] text-[var(--ac-text)] hover:border-[var(--ac-accent)]',
      },
      size: {
        xs: 'h-6 px-2 text-[12px]',
        sm: 'h-7 px-2.5 text-[12px]',
        md: 'h-8 px-3 text-[13px]',
        icon: 'h-7 w-7 p-0',
        'icon-sm': 'h-6 w-6 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'sm',
    },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  readonly ref?: Ref<HTMLButtonElement>
  readonly unstyled?: boolean
}

/** 基础按钮原语；传入 unstyled 时仅保留语义与 className */
export function Button({
  className,
  variant,
  size,
  unstyled = false,
  type = 'button',
  ref,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(!unstyled && buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
}
