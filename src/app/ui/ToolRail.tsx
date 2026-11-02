/**
 * 左侧竖排工具栏:品牌标记 + 画布元素创建入口。
 *
 * 只负责展示与回调,不接触 store(与 A 的 Toolbar 保持同样的职责边界)。
 * data-testid 与既有 Toolbar 对齐,避免 UI 重构破坏组装层测试。
 */

import type { ShapeKind } from '../../shared/element'
import {
  CircleIcon,
  DiamondIcon,
  GridIcon,
  SparklesIcon,
  SquareIcon,
  TextIcon,
  TriangleIcon,
} from './icons'

interface ToolItem {
  readonly id: string
  readonly label: string
  readonly testId: string
  readonly icon: typeof TextIcon
  readonly kind: 'text' | ShapeKind
}

const TOOL_ITEMS: readonly ToolItem[] = [
  { id: 'text', label: '文本', testId: 'toolbar-create-text', icon: TextIcon, kind: 'text' },
  {
    id: 'rectangle',
    label: '矩形',
    testId: 'toolbar-create-rectangle',
    icon: SquareIcon,
    kind: 'rectangle',
  },
  {
    id: 'circle',
    label: '椭圆',
    testId: 'toolbar-create-circle',
    icon: CircleIcon,
    kind: 'circle',
  },
  {
    id: 'diamond',
    label: '菱形',
    testId: 'toolbar-create-diamond',
    icon: DiamondIcon,
    kind: 'diamond',
  },
  {
    id: 'triangle',
    label: '三角',
    testId: 'toolbar-create-triangle',
    icon: TriangleIcon,
    kind: 'triangle',
  },
]

export interface ToolRailProps {
  readonly onCreateText: () => void
  readonly onCreateShape: (kind: ShapeKind) => void
}

export function ToolRail({ onCreateText, onCreateShape }: ToolRailProps) {
  return (
    <aside className="rail" aria-label="画布工具栏">
      <div className="brand" title="Canvas AI" aria-label="Canvas AI">
        <SparklesIcon size={22} />
      </div>

      <div className="rail-section-label">插入</div>
      <nav className="rail-tools" aria-label="元素工具">
        {TOOL_ITEMS.map((item) => {
          const ToolIcon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              className="rail-btn"
              data-testid={item.testId}
              title={`添加${item.label}`}
              aria-label={`添加${item.label}`}
              onClick={() => {
                if (item.kind === 'text') {
                  onCreateText()
                } else {
                  onCreateShape(item.kind)
                }
              }}
            >
              <ToolIcon size={19} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="rail-spacer" />
      <div className="rail-badge" title="M1 垂直切片">
        <GridIcon size={16} />
        <span>M1</span>
      </div>
    </aside>
  )
}
