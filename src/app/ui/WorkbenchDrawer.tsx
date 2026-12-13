import { GlassLayer, SelectionLens } from '../../ui/Glass'
/**
 * 「对话与审计」抽屉(issue #191):原右侧三标签协作舱降级而来。
 *
 * 以浮层形式覆盖在画布舞台右侧(定位见样式表 `.workspace-body > .right-workbench`),
 * 不挤压画布;左缘可拖拽调宽,标题行内可一键收起。
 * 这里只负责抽屉外壳(调宽把手、标签栏、收起按钮),各标签的内容由调用方以 children 传入。
 */

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ActivityIcon, CloseIcon, SlidersIcon, SparklesIcon } from './icons'
import { AI_COLLAB_LABEL, DRAWER_LABEL, type RightTab } from './navSemantics'

export interface WorkbenchDrawerProps {
  readonly tab: RightTab
  readonly onTabChange: (tab: RightTab) => void
  /** 操作日志条数;大于 0 时显示在「操作日志」标签上 */
  readonly auditCount: number
  readonly width: number
  readonly onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  readonly onClose: () => void
  /** 在抽屉内按下指针或获得焦点:调用方据此把抽屉记为当前操作的面 */
  readonly onInteract: () => void
  readonly children: ReactNode
}

export function WorkbenchDrawer({
  tab,
  onTabChange,
  auditCount,
  width,
  onResizeStart,
  onClose,
  onInteract,
  children,
}: WorkbenchDrawerProps) {
  return (
    <aside
      className="right-workbench workbench-drawer"
      style={{ width }}
      data-testid="right-workbench"
      aria-label={DRAWER_LABEL}
      onPointerDownCapture={onInteract}
      onFocusCapture={onInteract}
    >
      <div
        className="right-resize-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={`调整${DRAWER_LABEL}抽屉宽度`}
        onPointerDown={onResizeStart}
      />
      <div className="right-workbench-inner">
        <GlassLayer />
        <div className="right-tabs" role="tablist" aria-label={`${DRAWER_LABEL}标签`}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'agent'}
            data-testid="right-tab-agent"
            className={`right-tab-btn${tab === 'agent' ? ' active' : ''}`}
            onClick={() => onTabChange('agent')}
          >
            {tab === 'agent' && <SelectionLens group="drawer" />}
            <SparklesIcon size={13} />
            <span>{AI_COLLAB_LABEL}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inspector'}
            data-testid="right-tab-inspector"
            className={`right-tab-btn${tab === 'inspector' ? ' active' : ''}`}
            onClick={() => onTabChange('inspector')}
          >
            {tab === 'inspector' && <SelectionLens group="drawer" />}
            <SlidersIcon size={13} />
            <span>属性</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'audit'}
            data-testid="right-tab-audit"
            className={`right-tab-btn${tab === 'audit' ? ' active' : ''}`}
            onClick={() => onTabChange('audit')}
          >
            {tab === 'audit' && <SelectionLens group="drawer" />}
            <ActivityIcon size={13} />
            <span>轨迹</span>
            {auditCount > 0 && <span className="right-tab-count">{auditCount}</span>}
          </button>
          <button
            type="button"
            className="right-collapse-inline-btn"
            aria-label={`收起${DRAWER_LABEL}`}
            title={`收起${DRAWER_LABEL}`}
            data-testid="drawer-close-btn"
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </div>
        <div className="right-tab-body">{children}</div>
      </div>
    </aside>
  )
}
