/**
 * 左侧工作区导航:品牌、新建/导航、元素工具、最近画布与用户。
 *
 * 纯展示 + 回调,不接触 store;工具按钮的 data-testid 与既有工具栏保持一致。
 */

import type { ShapeKind } from '../../shared/element'
import {
  CircleIcon,
  DiamondIcon,
  FolderIcon,
  GridIcon,
  HexagonIcon,
  HistoryIcon,
  PlusIcon,
  StarIcon,
  SettingsIcon,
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
    label: '三角形',
    testId: 'toolbar-create-triangle',
    icon: TriangleIcon,
    kind: 'triangle',
  },
  {
    id: 'hexagon',
    label: '六边形',
    testId: 'toolbar-create-hexagon',
    icon: HexagonIcon,
    kind: 'hexagon',
  },
  {
    id: 'star',
    label: '星形',
    testId: 'toolbar-create-star',
    icon: StarIcon,
    kind: 'star',
  },
]

export interface SidebarProps {
  readonly onCreateText: () => void
  readonly onCreateShape: (kind: ShapeKind) => void
  /** 聚焦对话流里的 Agent 输入框 */
  readonly onFocusAgent: () => void
  /** 清空画布,开始一张新画布 */
  readonly onNewCanvas: () => void
  /** 删除本机所有画布与 Agent session */
  readonly onClearAllCanvas: () => void
  /** 切到完整画布编辑器 */
  readonly onShowCanvas: () => void
  /** 回到对话流并定位执行记录 */
  readonly onShowHistory: () => void
  readonly activeView: 'feed' | 'canvas' | null
  /** 首页只保留入口, 画布工具与最近列表进入工作区后再显示 */
  readonly workspaceStarted: boolean
  readonly canvases: readonly {
    readonly id: string
    readonly title: string
    readonly active: boolean
  }[]
  readonly onSwitchCanvas: (id: string) => void
  /** 打开右侧设置抽屉(issue #57) */
  readonly onOpenSettings: () => void
  /** 当前是否已打开,用于高亮设置按钮 */
  readonly settingsOpen?: boolean
}

export function Sidebar({
  onCreateText,
  onCreateShape,
  onFocusAgent,
  onNewCanvas,
  onClearAllCanvas,
  onShowCanvas,
  onShowHistory,
  activeView,
  workspaceStarted,
  canvases,
  onSwitchCanvas,
  onOpenSettings,
  settingsOpen = false,
}: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="工作区导航">
      <div className="sidebar-brand">
        <div className="brand-mark">
          <SparklesIcon size={18} />
        </div>
        <div className="brand-text">
          <strong>Canvas AI</strong>
          <span>智能画布工作台</span>
        </div>
      </div>

      <button type="button" className="new-canvas-btn" onClick={onNewCanvas}>
        <PlusIcon size={17} />
        新建画布
      </button>

      <nav className="sidebar-nav" aria-label="主导航">
        <button
          type="button"
          className={`nav-item${activeView === 'canvas' ? ' active' : ''}`}
          aria-current={activeView === 'canvas' ? 'page' : undefined}
          onClick={onShowCanvas}
        >
          <GridIcon size={16} />
          画布
        </button>
        <button
          type="button"
          className={`nav-item${activeView === 'feed' ? ' active' : ''}`}
          aria-current={activeView === 'feed' ? 'page' : undefined}
          onClick={onFocusAgent}
        >
          <SparklesIcon size={16} />
          Agent
          <span className="nav-new">AI</span>
        </button>
        <button type="button" className="nav-item" onClick={onShowHistory}>
          <HistoryIcon size={16} />
          执行历史
        </button>
      </nav>

      {workspaceStarted && (
        <div className="sidebar-section">
          <div className="sidebar-label">插入元素</div>
          <div className="side-tools">
            {TOOL_ITEMS.map((item) => {
              const ToolIcon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  className="side-tool"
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
                  <span className="side-tool-icon">
                    <ToolIcon size={16} />
                  </span>
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="sidebar-section sidebar-recent">
        <div className="sidebar-label">最近画布</div>
        <div className="recent-list">
          {canvases.map((canvas) => (
            <button
              key={canvas.id}
              type="button"
              className={`recent-item${canvas.active ? ' active' : ''}`}
              aria-current={canvas.active ? 'page' : undefined}
              onClick={() => onSwitchCanvas(canvas.id)}
            >
              <span className="recent-icon">
                <FolderIcon size={14} />
              </span>
              <span className="recent-name">{canvas.title}</span>
              <span className="recent-meta">{canvas.active ? '当前' : '切换'}</span>
            </button>
          ))}
        </div>
        <button type="button" className="clear-all-btn" onClick={onClearAllCanvas}>
          清空所有画布
        </button>
      </div>

      <div className="sidebar-spacer" />

      <div className="sidebar-footer">
        <div className="user-chip">
          <div className="avatar">B</div>
          <div className="user-meta">
            <strong>成员 B</strong>
            <span>Agent Runtime</span>
          </div>
          <button
            type="button"
            className={`user-settings${settingsOpen ? ' active' : ''}`}
            aria-label="设置"
            aria-expanded={settingsOpen}
            title="设置"
            onClick={onOpenSettings}
          >
            <SettingsIcon size={16} />
          </button>
        </div>
      </div>
    </aside>
  )
}
