/**
 * 应用外壳图标(纯展示):画布工具栏、顶栏与品牌标记。
 * 统一使用 currentColor + 1.8 描边,由 CSS 控制尺寸与颜色。
 */

import type { ReactNode, SVGProps } from 'react'

export interface AppIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  readonly size?: number
}

function Icon({ size = 18, children, ...props }: AppIconProps & { children: ReactNode }) {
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

export function SparklesIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z" />
      <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
    </Icon>
  )
}

export function PlusIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  )
}

export function CloseIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  )
}

export function TextIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 6h14M12 6v12M8 18h8" />
    </Icon>
  )
}

export function SquareIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
    </Icon>
  )
}

export function CircleIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="8" />
    </Icon>
  )
}

export function DiamondIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l9 9-9 9-9-9 9-9z" />
    </Icon>
  )
}

export function HexagonIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M7.5 4h9L21 12l-4.5 8h-9L3 12l4.5-8z" />
    </Icon>
  )
}

export function StarIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z" />
    </Icon>
  )
}

export function TriangleIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4l9 16H3L12 4z" />
    </Icon>
  )
}

export function UndoIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h9a7 7 0 010 14H9" />
    </Icon>
  )
}

export function RedoIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9h-9a7 7 0 000 14h4" />
    </Icon>
  )
}

export function DownloadIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
    </Icon>
  )
}

export function ShareIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7" />
      <path d="M16 6l-4-4-4 4M12 2v14" />
    </Icon>
  )
}

export function GridIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Icon>
  )
}

export function ChevronDownIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  )
}

export function MousePointerIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 3l7 18 2.5-7.5L22 11 5 3z" />
    </Icon>
  )
}

export function HistoryIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 12a9 9 0 109-9 9 9 0 00-7.7 4.3" />
      <path d="M3 4v5h5M12 7v5l3 2" />
    </Icon>
  )
}

export function SettingsIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21h-4v-.1a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.9.3l-.1.1-2.8-2.8.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3v-4h.1a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.9l-.1-.1 2.8-2.8.1.1a1.7 1.7 0 001.9.3 1.7 1.7 0 001-1.5V3h4v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.9-.3l.1-.1 2.8 2.8-.1.1a1.7 1.7 0 00-.3 1.9 1.7 1.7 0 001.5 1h.1v4h-.1a1.7 1.7 0 00-1.5 1z" />
    </Icon>
  )
}

export function FolderIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
    </Icon>
  )
}

export function SendIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
    </Icon>
  )
}

export function ConnectorIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 12h10M14 8l4 4-4 4" />
    </Icon>
  )
}
