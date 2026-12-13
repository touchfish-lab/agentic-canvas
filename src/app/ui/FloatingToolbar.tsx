/**
 * 底部悬浮创作工具岛（Linear 实体工具条）：承接选择、抓手平移与 7 类元素快速创建。
 */

import { Separator } from '@components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@components/ui/tooltip'
import type { ShapeKind } from '../../shared/element'
import {
  CircleIcon,
  DiamondIcon,
  HandIcon,
  HexagonIcon,
  MousePointerIcon,
  SquareIcon,
  StarIcon,
  TextIcon,
  TriangleIcon,
} from './icons'
import { formatShortcut, withShortcutHint } from '../shortcutLabel'

export type CanvasToolMode = 'select' | 'pan' | 'text' | ShapeKind

export interface FloatingToolbarProps {
  readonly activeTool: CanvasToolMode
  readonly onToolChange: (tool: CanvasToolMode) => void
  readonly onCreateText: () => void
  readonly onCreateShape: (kind: ShapeKind) => void
}

const CREATE_ITEMS: readonly {
  readonly id: 'text' | ShapeKind
  readonly label: string
  readonly testId: string
  readonly icon: typeof TextIcon
}[] = [
  { id: 'text', label: '文本', testId: 'toolbar-create-text', icon: TextIcon },
  { id: 'rectangle', label: '矩形', testId: 'toolbar-create-rectangle', icon: SquareIcon },
  { id: 'circle', label: '椭圆', testId: 'toolbar-create-circle', icon: CircleIcon },
  { id: 'diamond', label: '菱形', testId: 'toolbar-create-diamond', icon: DiamondIcon },
  { id: 'triangle', label: '三角形', testId: 'toolbar-create-triangle', icon: TriangleIcon },
  { id: 'hexagon', label: '六边形', testId: 'toolbar-create-hexagon', icon: HexagonIcon },
  { id: 'star', label: '星形', testId: 'toolbar-create-star', icon: StarIcon },
]

export function FloatingToolbar({
  activeTool,
  onToolChange,
  onCreateText,
  onCreateShape,
}: FloatingToolbarProps) {
  return (
    <div className="floating-toolbar" role="toolbar" aria-label="画布创作工具岛">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={`ftool-btn${activeTool === 'select' ? ' active' : ''}`}
            title={withShortcutHint('选择模式', ['v'])}
            aria-label="选择模式"
            aria-pressed={activeTool === 'select'}
            onClick={() => onToolChange('select')}
          >
            <MousePointerIcon size={15} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{withShortcutHint('选择模式', ['v'])}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={`ftool-btn${activeTool === 'pan' ? ' active' : ''}`}
            title={`抓手平移视口 (${formatShortcut(['h'])} / 按住 ${formatShortcut(['space'])} 拖拽)`}
            aria-label="平移模式"
            aria-pressed={activeTool === 'pan'}
            onClick={() => onToolChange(activeTool === 'pan' ? 'select' : 'pan')}
          >
            <HandIcon size={15} />
          </button>
        </TooltipTrigger>
        <TooltipContent>
          抓手平移 ({formatShortcut(['h'])} / {formatShortcut(['space'])})
        </TooltipContent>
      </Tooltip>

      <Separator unstyled orientation="vertical" className="ftool-divider" />

      {CREATE_ITEMS.map((item) => {
        const ItemIcon = item.icon
        const isActive = activeTool === item.id
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`ftool-btn with-label${isActive ? ' active' : ''}`}
                data-testid={item.testId}
                title={`选择${item.label}，点击画布放置（双击直接放置）`}
                aria-label={`添加${item.label}`}
                aria-pressed={isActive}
                onClick={() => onToolChange(isActive ? 'select' : item.id)}
                onDoubleClick={() => {
                  if (item.id === 'text') onCreateText()
                  else onCreateShape(item.id)
                }}
              >
                <ItemIcon size={15} />
                <span className="ftool-label">{item.label}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent>点击画布放置{item.label}（双击直接插入）</TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
