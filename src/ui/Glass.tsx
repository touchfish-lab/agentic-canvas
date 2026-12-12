// 按上游 GlassButton、GlassToolbar 的组合方式接入，授权见 THIRD_PARTY_NOTICES.md。
import { Button } from '@base-ui/react/button'
import { Toolbar } from '@base-ui/react/toolbar'
import { LiquidGlass } from '@vepando/liquid-glass-react'
import { motion, useReducedMotion } from 'motion/react'
import type { ComponentPropsWithRef, ReactNode } from 'react'

// 折射层单独挂载，避免库内部的包裹元素干扰表单、网格、拖放与焦点。
export function GlassLayer() {
  if (typeof ResizeObserver === 'undefined') return null
  return (
    <LiquidGlass
      aria-hidden="true"
      className="glass-layer tw:absolute! tw:inset-0 tw:-z-10 tw:pointer-events-none"
      radius="auto"
      blur={12}
      bezel={9}
      refraction={0.75}
      dispersion={0}
      tint="var(--glass-veil)"
    />
  )
}

// 交互按钮共用玻璃材质，关闭库自带的按压缩放，保留原生 disabled、键盘与表单语义。
export function GlassButton({
  children,
  className,
  tone = 'neutral',
  ...props
}: ComponentPropsWithRef<'button'> & { tone?: 'neutral' | 'primary' | 'danger' }) {
  if (typeof ResizeObserver === 'undefined')
    return (
      <button {...props} className={className} data-tone={tone}>
        {children}
      </button>
    )
  return (
    <LiquidGlass
      render={<Button {...props} />}
      className={`glass-button ${className ?? ''}`}
      data-tone={tone}
      radius="auto"
      blur={5}
      bezel={6}
      refraction={0.8}
      dispersion={0}
      tint="var(--button-wash)"
    >
      {children}
    </LiquidGlass>
  )
}

// 选中项由 Motion 跟踪实际位置，避免按按钮序号推算位移。
export function SelectionLens({ group }: { group: 'tool' | 'drawer' | 'settings' }) {
  const reduced = useReducedMotion()
  return (
    <motion.span
      aria-hidden="true"
      data-lens={group}
      layoutId={reduced ? undefined : group}
      initial={false}
      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 470, damping: 34 }}
      className="tw:absolute tw:inset-0 tw:-z-10 tw:pointer-events-none tw:rounded-[inherit]"
    />
  )
}

// 竖排创作工具使用 Base UI 的方向键导航与焦点管理。
export function GlassToolbar({ children, label }: { children: ReactNode; label: string }) {
  return (
    <Toolbar.Root aria-label={label} orientation="vertical" className="floating-toolbar">
      <GlassLayer />
      {children}
    </Toolbar.Root>
  )
}
export const GlassTool = Toolbar.Button
