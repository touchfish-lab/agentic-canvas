/**
 * 左侧工作区导航:品牌、新建/导航、元素工具、最近画布与用户。
 *
 * 纯展示 + 回调,不接触 store;工具按钮的 data-testid 与既有工具栏保持一致。
 */

import type { ShapeKind } from '../../shared/element'
import { THEME_OPTIONS, type ThemeId } from './themes'
import {
  CircleIcon,
  DiamondIcon,
  FolderIcon,
  GridIcon,
  HistoryIcon,
  PlusIcon,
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
]

export interface SidebarProps {
  readonly onCreateText: () => void
  readonly onCreateShape: (kind: ShapeKind) => void
  /** 聚焦底部 Agent 输入框:用于“新建画布”和导航入口 */
  readonly onFocusAgent: () => void
  readonly theme: ThemeId
  readonly onThemeChange: (theme: ThemeId) => void
}

export function Sidebar({
  onCreateText,
  onCreateShape,
  onFocusAgent,
  theme,
  onThemeChange,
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

      <button type="button" className="new-canvas-btn" onClick={onFocusAgent}>
        <PlusIcon size={17} />
        新建画布
      </button>

      <nav className="sidebar-nav" aria-label="主导航">
        <button type="button" className="nav-item active" aria-current="page">
          <GridIcon size={16} />
          画布
        </button>
        <button type="button" className="nav-item" onClick={onFocusAgent}>
          <SparklesIcon size={16} />
          Agent
          <span className="nav-new">AI</span>
        </button>
        <button type="button" className="nav-item" onClick={onFocusAgent}>
          <HistoryIcon size={16} />
          执行历史
        </button>
      </nav>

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

      <div className="sidebar-section sidebar-recent">
        <div className="sidebar-label">最近画布</div>
        <div className="recent-list">
          <div className="recent-item active">
            <span className="recent-icon">
              <FolderIcon size={14} />
            </span>
            <span className="recent-name">未命名画布</span>
            <span className="recent-meta">当前</span>
          </div>
          <div className="recent-item muted">
            <span className="recent-icon">
              <FolderIcon size={14} />
            </span>
            <span className="recent-name">示例：登录流程</span>
            <span className="recent-meta">示例</span>
          </div>
        </div>
      </div>

      <div className="sidebar-spacer" />

      <div className="sidebar-footer">
        <div className="theme-switcher" aria-label="界面主题">
          <span className="theme-switcher-label">主题</span>
          <div className="theme-dots">
            {THEME_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`theme-dot${theme === option.id ? ' active' : ''}`}
                style={{ background: option.color }}
                aria-label={`${option.label}主题`}
                aria-pressed={theme === option.id}
                title={`${option.label}主题`}
                onClick={() => onThemeChange(option.id)}
              />
            ))}
          </div>
        </div>
        <div className="user-chip">
          <div className="avatar">B</div>
          <div className="user-meta">
            <strong>成员 B</strong>
            <span>Agent Runtime</span>
          </div>
          <button
            type="button"
            className="user-settings"
            aria-label="设置"
            title="设置（M2）"
            disabled
          >
            <SettingsIcon size={16} />
          </button>
        </div>
      </div>
    </aside>
  )
}
