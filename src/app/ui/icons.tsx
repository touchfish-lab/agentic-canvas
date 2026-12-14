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

export function SunIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </Icon>
  )
}

export function MoonIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
    </Icon>
  )
}

export function SearchIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </Icon>
  )
}

export function CopyIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
    </Icon>
  )
}

export function TrashIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M6 6l1 14a2 2 0 002 2h6a2 2 0 002-2l1-14" />
    </Icon>
  )
}

export function ActivityIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M22 12h-4l-3 7-6-14-3 7H2" />
    </Icon>
  )
}

export function SlidersIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </Icon>
  )
}

export function SidebarToggleIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </Icon>
  )
}

export function HandIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M18 11V6a2 2 0 00-4 0v4M14 10V4a2 2 0 00-4 0v6M10 10.5V6a2 2 0 00-4 0v8" />
      <path d="M18 8a2 2 0 114 0v6a8 8 0 01-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 012.83-2.82L7 15" />
    </Icon>
  )
}

export function MapIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6z" />
      <path d="M9 3v15M15 6v15" />
    </Icon>
  )
}

export function CheckCircleIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </Icon>
  )
}

export function MonitorIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </Icon>
  )
}

export function PanelRightIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </Icon>
  )
}

export function MoreHorizontalIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </Icon>
  )
}

/** 铅笔:顶栏画布标题旁的重命名入口(issue #154) */
export function EditIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 20h4l10.5-10.5a2.12 2.12 0 00-3-3L5 17v3z" />
      <path d="M13.5 8.5l3 3" />
    </Icon>
  )
}

export function UploadIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 15V3M7 8l5-5 5 5M4 21h16" />
    </Icon>
  )
}

export function AtSignIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 006 0v-1a10 10 0 10-3.92 7.94" />
    </Icon>
  )
}

export function PaletteIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="13.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="8.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="6.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
      <path d="M12 2a10 10 0 000 20 1.8 1.8 0 001.8-1.8c0-.46-.18-.89-.48-1.22-.3-.32-.48-.76-.48-1.22a1.8 1.8 0 011.8-1.8H16a6 6 0 006-6c0-4.96-4.48-8-10-8z" />
    </Icon>
  )
}

export function MaximizeIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </Icon>
  )
}

export function MinimizeIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </Icon>
  )
}

export function HelpIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.2 9.2a2.9 2.9 0 015.6 1c0 1.9-2.8 2.5-2.8 4" />
      <path d="M12 17.2h.01" />
    </Icon>
  )
}

/** Canvas AI 专属品牌图形标：两个空间节点卡片与连线构成的画布微缩符号 */
export function BrandLogoIcon(props: AppIconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2.2" fill="currentColor" stroke="none" />
      <rect x="13" y="13" width="7.5" height="7.5" rx="2.2" strokeWidth={2} />
      <path d="M11 7.25h3.25a2.5 2.5 0 012.5 2.5V13" strokeWidth={2} />
      <circle cx="7.25" cy="16.75" r="2" fill="currentColor" opacity="0.55" stroke="none" />
    </Icon>
  )
}
