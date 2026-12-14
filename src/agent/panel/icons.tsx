/**
 * 对话面板图标(纯展示):保持 agent 模块不反向依赖 app 外壳。
 */

import type { ReactNode, SVGProps } from 'react'

interface PanelIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  readonly size?: number
}

function Icon({ size = 18, children, ...props }: PanelIconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  )
}

export function SparklesIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
    </Icon>
  )
}

export function SendIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
    </Icon>
  )
}

export function PaperclipIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M21 11l-9 9a5 5 0 01-7-7l9-9a3 3 0 014 4l-9 9a1 1 0 01-2-2l8-8" />
    </Icon>
  )
}

export function MoreIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function CheckIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M20 6L9 17l-5-5" />
    </Icon>
  )
}

export function AlertIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" />
      <path d="M12 9v4M12 17h.01" />
    </Icon>
  )
}

export function LoaderIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M21 12a9 9 0 11-6.2-8.6" />
    </Icon>
  )
}

export function BotIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 3v4M8 12h.01M16 12h.01M9 16h6" />
    </Icon>
  )
}

export function ChevronIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M9 6l6 6-6 6" />
    </Icon>
  )
}

export function LayersIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l9 5-9 5-9-5 9-5z" />
      <path d="M3 12l9 5 9-5M3 16l9 5 9-5" />
    </Icon>
  )
}

export function StopIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function PanelRightIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M15 4v16" />
      <path d="M8.5 10L11 12l-2.5 2" />
    </Icon>
  )
}

export function ExpandLinesIcon(props: PanelIconProps) {
  return (
    <Icon {...props}>
      <path d="M8 5l4-3 4 3M16 19l-4 3-4-3M4 12h16" />
    </Icon>
  )
}
