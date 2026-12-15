/**
 * 画布即主界面的工作台外壳(issue #191)。
 *
 * 只负责布局,不持有任何业务状态:
 * - 顶栏在上,画布舞台占满下方全部区域;
 * - 「对话与审计」抽屉以浮层形式覆盖在舞台右侧,展开 / 收起都不改变舞台(以及画布 `<svg>`)的尺寸;
 * - 为后续 issue 预留三个悬浮插槽:统一指令栏(#192)、改动回执(#193)、体检胶囊(#196)。
 *   插槽未传入(undefined / null / false)时不渲染任何占位 DOM。
 */

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

/** 抽屉展开后，未被遮挡的舞台宽度低于该阈值时进入覆盖态，避免指令栏与轻提示被压扁或挤出舞台 */
const MIN_STAGE_WIDTH_FOR_SIDE_BY_SIDE = 320
/** 与 workbench.css 中 `.workbench-drawer` 的 `max-width: calc(100% - 24px)` 保持一致 */
const DRAWER_MAX_WIDTH_GUTTER = 24

export interface WorkbenchShellProps {
  /** 顶栏 */
  readonly topbar: ReactNode
  /** 画布舞台;未传入时不渲染舞台区域(例如全屏对话视图) */
  readonly stage?: ReactNode
  /** 与舞台互斥的次级视图(当前为全屏对话视图),渲染在顶栏与舞台之间,自行管理显隐 */
  readonly secondaryView?: ReactNode
  /** 统一画布指令栏(#192):悬浮在舞台底部居中 */
  readonly commandBar?: ReactNode
  /** 原地改动回执(#193):悬浮在舞台顶部居中 */
  readonly changeReceipt?: ReactNode
  /** 静默体检胶囊(#196):悬浮在舞台右侧可用区域 */
  readonly healthCapsule?: ReactNode
  /** 「对话与审计」抽屉内容;仅在 drawerOpen 为真时渲染 */
  readonly drawer?: ReactNode
  /** 抽屉是否展开 */
  readonly drawerOpen: boolean
  /** 抽屉宽度(px):展开时写入 `--workbench-drawer-inset`,底部居中的悬浮件据此在未被遮挡的区域内居中 */
  readonly drawerWidth?: number
}

/** 插槽是否有内容:undefined / null / false / 空串都视为未传入 */
function hasSlot(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== ''
}

export function WorkbenchShell({
  topbar,
  stage,
  secondaryView,
  commandBar,
  changeReceipt,
  healthCapsule,
  drawer,
  drawerOpen,
  drawerWidth = 0,
}: WorkbenchShellProps) {
  const stageShown = hasSlot(stage)
  const drawerShown = drawerOpen && hasSlot(drawer)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [bodyWidth, setBodyWidth] = useState(0)

  useLayoutEffect(() => {
    const node = bodyRef.current
    if (node === null) return
    const updateWidth = () => {
      const next = Math.round(node.clientWidth)
      setBodyWidth((prev) => (prev === next ? prev : next))
    }
    updateWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateWidth)
    observer.observe(node)
    return () => observer.disconnect()
  }, [stageShown])

  const effectiveDrawerWidth = drawerShown
    ? bodyWidth > 0
      ? Math.min(drawerWidth, Math.max(0, bodyWidth - DRAWER_MAX_WIDTH_GUTTER))
      : drawerWidth
    : 0
  const drawerCoversStage =
    drawerShown &&
    bodyWidth > 0 &&
    bodyWidth - effectiveDrawerWidth < MIN_STAGE_WIDTH_FOR_SIDE_BY_SIDE
  // 浮层实际高度会随缩放档、选区收纳和字体变化，按布局后的边界依次避让。
  const showHealth = hasSlot(healthCapsule)
  useLayoutEffect(() => {
    const body = bodyRef.current
    const canvas = body?.querySelector('.canvas-stage')
    if (!body || !canvas) return
    const controls = '.viewport-bar, .selection-toolbar-wrap, .shortcuts-hint-toast'
    let guard: HTMLElement | null = null
    let tabs: HTMLElement | null = null
    let map: HTMLElement | null = null
    let bar: HTMLElement | null = null
    const place = () => {
      const bottom = (selector: string) => {
        const el = canvas.querySelector<HTMLElement>(selector)
        return el ? el.offsetTop + el.offsetHeight : 0
      }
      const hintTop =
        Math.ceil(Math.max(bottom('.viewport-bar'), bottom('.selection-toolbar-wrap'))) + 10
      body.style.setProperty('--hint-top', hintTop + 'px')
      // 小地图会随多行指令栏上移，删除确认条必须留在两者上方。
      if (map || bar) {
        const limit = Math.min(map?.offsetTop ?? Infinity, bar?.offsetTop ?? Infinity)
        body.style.setProperty('--guard-limit', limit - 10 + 'px')
      } else body.style.removeProperty('--guard-limit')
      if (guard && tabs) {
        const gap = hintTop + guard.offsetHeight + 10 - tabs.offsetHeight
        body.style.setProperty('--guard-drawer-gap', Math.max(0, gap) + 'px')
      } else body.style.removeProperty('--guard-drawer-gap')
      const hint = canvas.querySelector<HTMLElement>('.shortcuts-hint-toast')
      body.style.setProperty('--health-top', hintTop + (hint ? hint.offsetHeight + 10 : 0) + 'px')
    }
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    // 选区条和小地图可能只改变位置，尺寸观察器不会收到该变化。
    const shift = new MutationObserver(place)
    const track = () => {
      shift.disconnect()
      guard = canvas.querySelector<HTMLElement>('.delete-guard-card')
      tabs = guard && body.querySelector<HTMLElement>('.right-tabs-bar')
      map = guard && canvas.querySelector<HTMLElement>('.canvas-minimap, .minimap-collapsed-btn')
      bar = guard && body.querySelector<HTMLElement>('.workbench-slot-command-bar')
      for (const el of [canvas.querySelector('.selection-toolbar-wrap'), map]) {
        if (el) shift.observe(el, { attributes: true, attributeFilter: ['style'] })
      }
      resize?.disconnect()
      resize?.observe(body)
      for (const el of [guard, tabs, map, bar]) {
        if (el) resize?.observe(el)
      }
      canvas.querySelectorAll(controls).forEach((el) => resize?.observe(el))
      place()
    }
    track()
    const changes = new MutationObserver(track)
    changes.observe(canvas, { childList: true })
    return () => {
      resize?.disconnect()
      changes.disconnect()
      shift.disconnect()
    }
  }, [stageShown, drawerShown, drawerWidth, showHealth])

  const bodyStyle = {
    '--workbench-drawer-inset': `${drawerShown ? drawerWidth : 0}px`,
  } as CSSProperties
  return (
    <section className="workspace" data-testid="workbench-shell">
      {topbar}
      {secondaryView}
      {stageShown && (
        <div
          ref={bodyRef}
          className="workspace-body has-drawer-motion"
          data-testid="workspace-body"
          data-drawer-open={drawerShown ? 'true' : 'false'}
          data-drawer-covers-stage={drawerCoversStage ? 'true' : 'false'}
          style={bodyStyle}
        >
          {stage}
          {hasSlot(changeReceipt) && (
            <div
              className="workbench-slot workbench-slot-change-receipt"
              data-testid="workbench-slot-change-receipt"
            >
              {changeReceipt}
            </div>
          )}
          {hasSlot(commandBar) && (
            <div
              className="workbench-slot workbench-slot-command-bar"
              data-testid="workbench-slot-command-bar"
            >
              {commandBar}
            </div>
          )}
          {hasSlot(healthCapsule) && (
            <div
              className="workbench-slot workbench-slot-health-capsule"
              data-testid="workbench-slot-health-capsule"
            >
              {healthCapsule}
            </div>
          )}
          {drawerShown && drawer}
        </div>
      )}
    </section>
  )
}
