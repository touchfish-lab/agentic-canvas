/**
 * 「对话与审计」右侧浮层抽屉(issue #191)：基于 Radix Tabs 构建三标签切换。
 *
 * 以浮层形式覆盖在画布舞台右侧, 不挤压画布；左缘可拖拽调宽, 标题行内可一键收起。
 */

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Button } from '@components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@components/ui/tabs'
import { ActivityIcon, CloseIcon, SlidersIcon, SparklesIcon } from './icons'
import { AI_COLLAB_LABEL, DRAWER_LABEL, type RightTab } from './navSemantics'

export interface WorkbenchDrawerProps {
  readonly tab: RightTab
  readonly onTabChange: (tab: RightTab) => void
  readonly auditCount: number
  readonly width: number
  readonly onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  readonly onClose: () => void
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
      <Tabs
        value={tab}
        onValueChange={(next) => onTabChange(next as RightTab)}
        className="right-workbench-inner"
      >
        <div className="right-tabs-bar">
          <TabsList unstyled className="right-tabs" aria-label={`${DRAWER_LABEL}标签`}>
            <TabsTrigger
              unstyled
              value="agent"
              data-testid="right-tab-agent"
              className={`right-tab-btn${tab === 'agent' ? ' active' : ''}`}
              onClick={() => onTabChange('agent')}
            >
              <SparklesIcon size={13} />
              <span>{AI_COLLAB_LABEL}</span>
            </TabsTrigger>
            <TabsTrigger
              unstyled
              value="inspector"
              data-testid="right-tab-inspector"
              className={`right-tab-btn${tab === 'inspector' ? ' active' : ''}`}
              onClick={() => onTabChange('inspector')}
            >
              <SlidersIcon size={13} />
              <span>属性</span>
            </TabsTrigger>
            <TabsTrigger
              unstyled
              value="audit"
              data-testid="right-tab-audit"
              className={`right-tab-btn${tab === 'audit' ? ' active' : ''}`}
              onClick={() => onTabChange('audit')}
            >
              <ActivityIcon size={13} />
              <span>轨迹</span>
              {auditCount > 0 && <span className="right-tab-count tabular-nums">{auditCount}</span>}
            </TabsTrigger>
          </TabsList>
          <Button
            unstyled
            type="button"
            className="right-collapse-inline-btn"
            aria-label={`收起${DRAWER_LABEL}`}
            title={`收起${DRAWER_LABEL}`}
            data-testid="drawer-close-btn"
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </Button>
        </div>
        <div className="right-tab-body">{children}</div>
      </Tabs>
    </aside>
  )
}
