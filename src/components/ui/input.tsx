import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from 'react'
import { cn } from '@lib/utils'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly ref?: Ref<HTMLInputElement>
  readonly unstyled?: boolean
}

/** 单行输入框原语；传入 unstyled 时由外部 className 接管样式 */
export function Input({ className, unstyled = false, type = 'text', ref, ...props }: InputProps) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        !unstyled &&
          'flex h-8 w-full rounded-[6px] border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] px-2.5 text-[13px] text-[var(--ac-text)] placeholder:text-[var(--ac-muted)] transition-[border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:border-[var(--ac-accent)] focus-visible:shadow-[0_0_0_2px_var(--ac-accent-soft)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly ref?: Ref<HTMLTextAreaElement>
  readonly unstyled?: boolean
}

/** 多行文本域原语；传入 unstyled 时由外部 className 接管样式 */
export function Textarea({ className, unstyled = false, ref, ...props }: TextareaProps) {
  return (
    <textarea
      ref={ref}
      className={cn(
        !unstyled &&
          'flex min-h-[72px] w-full rounded-[6px] border border-[var(--ac-line-strong)] bg-[var(--ac-elevated)] px-3 py-2 text-[14px] text-[var(--ac-text)] placeholder:text-[var(--ac-muted)] transition-[border-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:border-[var(--ac-accent)] focus-visible:shadow-[0_0_0_2px_var(--ac-accent-soft)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}
