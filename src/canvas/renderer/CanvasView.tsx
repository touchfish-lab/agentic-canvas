import { useLayoutElements } from './useLayoutElements'
import { routeEdge, containers, containsChild, connectorPaintOrder } from '../layout/spatial'
/**
 * 画布 SVG 视图(任务 6.1, M1-F, M2 交互增强与视觉打磨)
 *
 * 规范依据:
 * - openspec/changes/m1-vertical-slice/specs/canvas-rendering/spec.md
 * - openspec/changes/a-canvas-polish-and-collab/specs/canvas-interactions/spec.md
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 核心能力:
 * 1. Zustand(vanilla store)订阅驱动, store 变化自动重渲染
 * 2. 空白拖拽框选(Marquee)、Shift+Click 多选切换、多选整组拖拽与批量原子提交
 * 3. 拖拽智能对齐参考线与 5px 磁吸(按住 Alt 临时禁用磁吸)
 * 4. 连线选中高亮覆盖层、四向等比光标修正(nwse-resize / nesw-resize)、节点悬停轮廓
 * 5. 键盘快捷键: Delete/Backspace 删除、Arrow 方向键微调(1px / Shift+10px)、Ctrl/Cmd+A 全选、Escape 取消选中
 */

import { drawGhostEdge, enterGhostNode, useCreationTrace } from './flowMotion'
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type {
  AnchorPosition,
  CanvasElement,
  ConnectorElement,
  Point,
  ShapeKind,
  Size,
} from '../../shared/element'
import type { PlannedChanges } from '../../shared/tool-protocol'
import {
  computeAnchorPoint,
  computeBoundingBox,
  computeConnectorPathPoints,
  resolveConnectorSide,
} from '../../shared/geometry'
import type { CanvasStore } from '../../shared/store'
import type { AttributionKind, ElementAttribution } from '../attribution'
import { transientHighlightColor, type TransientHighlight } from '../attributionHighlight'
import { DEFAULT_SHAPE_SIZE, DEFAULT_TEXT_SIZE } from '../interactions/userTransactions'
import {
  CONNECT_SIDES,
  findConnectTargetWithSnap,
  findConnectorAtPoint,
  type ConnectorReconnectPayload,
} from '../interactions/connectorEditing'
import { computeEqualSpacingSnap, type SpacingGuideSegment } from '../interactions/equalSpacingSnap'
import { hasOpenModal } from '../interactions/modalGuard'
import { resolveConnectorPath, roundedPolylinePath } from './connectorPath'
import { ElementView } from './ElementView'
import { SpacingGuidesLayer } from './SpacingGuidesLayer'
import { type CanvasLod } from './lod'
import { SceneFrameLayer } from './SceneFrameLayer'
import {
  SCENE_FRAME_PADDING,
  SCENE_FRAME_TITLE_HEIGHT,
  collectSceneFrames,
  isInsideFrame,
  sceneFrameChildren,
  sceneFrameMoveElements,
} from './sceneFrame'
import type { StreamingGhostElement, StreamingGhostNode } from './streamingGhost'
import { DEFAULT_CANVAS_VISUAL_THEME, HIGHLIGHT_PADDING, type CanvasVisualTheme } from './theme'
import { useCanvasSnapshot } from './useCanvasSnapshot'

export type { ConnectorReconnectPayload }
export type {
  StreamingGhostConnector,
  StreamingGhostElement,
  StreamingGhostNode,
} from './streamingGhost'

const CANVAS_DEFAULT_WIDTH = 1600
const CANVAS_DEFAULT_HEIGHT = 1000
const SNAP_THRESHOLD_PX = 5
const MARQUEE_MIN_DRAG_PX = 3
/** 允许元素向画板外延展的自由空间边界，消除撞上固定画板边缘空气墙的束缚感 */
const WORLD_OVERFLOW_X = 2400
const WORLD_OVERFLOW_Y = 1600

export interface CanvasConnection {
  readonly fromId: string
  readonly toId: string
  readonly fromAnchor: Exclude<AnchorPosition, 'auto' | 'center'>
  readonly toAnchor: Exclude<AnchorPosition, 'auto' | 'center'>
}

export type ConnectSide = CanvasConnection['fromAnchor']

export interface ElementMoveItem {
  readonly id: string
  readonly position: Point
}

export interface AlignmentGuide {
  readonly axis: 'x' | 'y'
  readonly position: number
  readonly from: number
  readonly to: number
}

export interface ChangeReceiptGlowBox {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface ChangeReceiptGlowState {
  readonly createdIds: readonly string[]
  readonly updatedIds: readonly string[]
  readonly deletedBoxes: readonly ChangeReceiptGlowBox[]
  readonly active: boolean
}

export interface CanvasViewProps {
  /** 画布 store 实例 */
  readonly store: CanvasStore
  /** 画布逻辑原点 X（默认 0；向负方向扩张时为负值） */
  readonly originX?: number
  /** 画布逻辑原点 Y（默认 0；向负方向扩张时为负值） */
  readonly originY?: number
  /** 逻辑坐标宽度 */
  readonly width?: number
  /** 逻辑坐标高度 */
  readonly height?: number
  /** 双击画布空白处的回调, 参数为双击位置的画布逻辑坐标 */
  readonly onCanvasDoubleClick?: (point: Point) => void
  /** 点击单个元素/空白处的选择回调; null 表示清空选择 */
  readonly onElementSelect?: (id: string | null) => void
  /** 多选/框选/全选集合变化回调 */
  readonly onSelectionChange?: (ids: readonly string[]) => void
  /** 拖动单个元素后提交新的位置 */
  readonly onElementMove?: (id: string, position: Point) => void
  /** 多选整组拖动或方向键微调后批量提交新位置(单条归因事务) */
  readonly onElementsMove?: (moves: readonly ElementMoveItem[]) => void
  /** 拖拽手柄后提交新的几何 */
  readonly onElementResize?: (id: string, geometry: { position: Point; size: Size }) => void
  /** 双击已有元素(含节点与连线), 用于就地编辑文字/标签 */
  readonly onElementDoubleClick?: (id: string) => void
  /** Delete/Backspace 删除当前选择 */
  readonly onDeleteSelected?: (ids: readonly string[]) => void
  /** 从已有元素拖出连接后创建 connector */
  readonly onConnect?: (connection: CanvasConnection) => void
  /** 拖拽已有连线端点重连至其他节点或锚点 */
  readonly onReconnect?: (payload: ConnectorReconnectPayload) => void
  /** 是否开启归因着色角标 */
  readonly showAttribution?: boolean
  /** 元素归因字典(开启归因着色时传入) */
  readonly attributions?: Readonly<Record<string, ElementAttribution>>
  /** 按归因类别聚焦筛选(不匹配的元素半透明弱化) */
  readonly attributionFilter?: AttributionKind | null
  /** 悬停轮次 / 协作者时的瞬态高亮叠加层(独立于透镜开关,不写 Store) */
  readonly transientHighlight?: TransientHighlight | null
  /** 视口平移等外部手势激活时禁用画布内部指针捕获 */
  readonly interactionDisabled?: boolean
  /** 当前画布激活的快捷工具模式 */
  readonly activeCreateTool?: 'select' | 'pan' | 'text' | ShapeKind
  /** 处于创建工具模式时点击空白画布坐标的回调 */
  readonly onCreateAtPoint?: (point: Point) => void
  /** 批量删除保护计划(在用户确认前以并集红色虚线框展示) */
  readonly plannedPreview?: PlannedChanges | null
  /** 原地改动回执描边发光层状态（新增绿 / 修改橙 / 删除红，约 3s 淡出） */
  readonly changeReceiptGlow?: ChangeReceiptGlowState | null
  /** 工具参数流式生成期间的乐观虚影列表（只读预览，不写入 store、不拦截交互） */
  readonly streamingGhosts?: readonly StreamingGhostElement[]
  /** 画布视觉主题配置（缺省时使用默认亮色主题） */
  readonly canvasTheme?: CanvasVisualTheme
  /** 当前视口的离散语义缩放层级 */
  readonly lod?: CanvasLod
  /** 当前视口缩放比例,用于远景字号补偿 */
  readonly viewportScale?: number
  /** 暴露内部 SVG 节点引用供导出能力读取 */
  readonly svgRefCallback?: (svg: SVGSVGElement | null) => void
  /** 拖拽元素放到带 data-context-drop 的目标（如统一指令栏）上松手时触发，不提交位置移动事务（#198） */
  readonly onContextDrop?: (elementIds: readonly string[]) => void
  /** 将与当前选区/引用 Chip 一并注入模型的邻近元素 ID 列表，以淡虚线光圈标示（#198） */
  readonly contextHaloIds?: readonly string[]
  /** Frame「重排」按钮:复用 reflow_scene 能力 */
  readonly onReflowScene?: (sceneId: string) => void
  /** 点击画布场景框标题栏「编辑」按钮时直达结构化场景编辑器 */
  readonly onEditScene?: (sceneId: string) => void
  /** 归属节点拖出 Frame:位置 + 解绑由组装层放在同一条事务 */
  readonly onSceneDetach?: (detach: {
    readonly id: string
    readonly position: Point
    readonly sceneId: string
  }) => void
  /** Frame 标题栏整体平移:归属元素 + 场景句柄一次提交 */
  readonly onSceneFrameMove?: (moves: readonly ElementMoveItem[]) => void
  /** 叠加层(行内文本编辑器等), 渲染在画布容器内、SVG 之上 */
  readonly editingElementId?: string
  readonly children?: ReactNode
}

/** 命中检测：判断当前指针视口坐标是否位于带 `data-context-drop` 的目标上方（兼容真机与 jsdom） */
function findContextDropTarget(clientX: number, clientY: number): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const candidates = document.querySelectorAll<HTMLElement>('[data-context-drop]')
  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect()
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      return candidate
    }
  }
  if (typeof document.elementsFromPoint === 'function') {
    for (const node of document.elementsFromPoint(clientX, clientY)) {
      const drop = node.closest<HTMLElement>('[data-context-drop]')
      if (drop !== null) return drop
    }
  }
  return null
}

function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'),
  )
}

/** 页面坐标命中测试:指针捕获重定向合成事件后用它还原真实元素;jsdom 无此 API,按未命中处理 */
function elementAtPoint(clientX: number, clientY: number): Element | null {
  if (typeof document.elementFromPoint !== 'function') return null
  try {
    return document.elementFromPoint(clientX, clientY)
  } catch {
    return null
  }
}

function boxesIntersect(
  a: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  b: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): boolean {
  return (
    a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
  )
}

/** 计算移动包围盒相对其他静止节点的 5px 智能对齐吸附偏移与参考线 */
function computeSmartSnap(
  movingBox: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  },
  staticNodes: readonly CanvasElement[],
  canvasWidth: number,
  canvasHeight: number,
  previous: readonly AlignmentGuide[],
): { readonly snappedPosition: Point; readonly guides: readonly AlignmentGuide[] } {
  if (staticNodes.length === 0) {
    return { snappedPosition: { x: movingBox.x, y: movingBox.y }, guides: [] }
  }

  let bestDx: number | null = null
  let bestGuideX: AlignmentGuide | null = null
  let bestDy: number | null = null
  let bestGuideY: AlignmentGuide | null = null

  const movingAnchorsX = [
    movingBox.x,
    movingBox.x + movingBox.width / 2,
    movingBox.x + movingBox.width,
  ]
  const movingAnchorsY = [
    movingBox.y,
    movingBox.y + movingBox.height / 2,
    movingBox.y + movingBox.height,
  ]

  for (const other of staticNodes) {
    const ox = other.position.x
    const oy = other.position.y
    const ow = other.size.width
    const oh = other.size.height
    const targetAnchorsX = [ox, ox + ow / 2, ox + ow]
    const targetAnchorsY = [oy, oy + oh / 2, oy + oh]

    for (const mAnchor of movingAnchorsX) {
      for (const tAnchor of targetAnchorsX) {
        const diff = tAnchor - mAnchor
        const absDiff = Math.abs(diff)
        if (
          absDiff <=
            SNAP_THRESHOLD_PX +
              (previous.some((g) => g.axis === 'x' && g.position === tAnchor) ? 1.5 : 0) &&
          (bestDx === null || absDiff < Math.abs(bestDx))
        ) {
          const candidateX = movingBox.x + diff
          if (
            candidateX >= -WORLD_OVERFLOW_X &&
            candidateX + movingBox.width <= canvasWidth + WORLD_OVERFLOW_X
          ) {
            bestDx = diff
            bestGuideX = {
              axis: 'x',
              position: tAnchor,
              from: Math.min(movingBox.y, oy) - 12,
              to: Math.max(movingBox.y + movingBox.height, oy + oh) + 12,
            }
          }
        }
      }
    }

    for (const mAnchor of movingAnchorsY) {
      for (const tAnchor of targetAnchorsY) {
        const diff = tAnchor - mAnchor
        const absDiff = Math.abs(diff)
        if (
          absDiff <=
            SNAP_THRESHOLD_PX +
              (previous.some((g) => g.axis === 'y' && g.position === tAnchor) ? 1.5 : 0) &&
          (bestDy === null || absDiff < Math.abs(bestDy))
        ) {
          const candidateY = movingBox.y + diff
          if (
            candidateY >= -WORLD_OVERFLOW_Y &&
            candidateY + movingBox.height <= canvasHeight + WORLD_OVERFLOW_Y
          ) {
            bestDy = diff
            bestGuideY = {
              axis: 'y',
              position: tAnchor,
              from: Math.min(movingBox.x, ox) - 12,
              to: Math.max(movingBox.x + movingBox.width, ox + ow) + 12,
            }
          }
        }
      }
    }
  }

  const guides: AlignmentGuide[] = []
  if (bestGuideX !== null) guides.push(bestGuideX)
  if (bestGuideY !== null) guides.push(bestGuideY)

  return {
    snappedPosition: {
      x: movingBox.x + (bestDx ?? 0),
      y: movingBox.y + (bestDy ?? 0),
    },
    guides,
  }
}

/** 渲染文本或几何形状的虚线轮廓，供流式虚影与点击放置预览共用 */
function renderElementOutline(
  elementType: string,
  shapeKind: ShapeKind | undefined,
  box: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  },
  props: {
    readonly fill: string
    readonly stroke: string
    readonly strokeWidth: number
    readonly strokeDasharray?: string
  },
): ReactNode {
  const { x, y, width: w, height: h } = box
  const cx = x + w / 2
  const cy = y + h / 2
  if (elementType === 'shape' && shapeKind === 'circle') {
    return <ellipse cx={cx} cy={cy} rx={w / 2} ry={h / 2} {...props} />
  }
  if (elementType === 'shape' && shapeKind === 'diamond') {
    const points = `${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`
    return <polygon points={points} {...props} />
  }
  if (elementType === 'shape' && shapeKind === 'triangle') {
    const points = `${cx},${y} ${x + w},${y + h} ${x},${y + h}`
    return <polygon points={points} {...props} />
  }
  if (elementType === 'shape' && shapeKind === 'hexagon') {
    const inset = w * 0.22
    const points = [
      `${x + inset},${y}`,
      `${x + w - inset},${y}`,
      `${x + w},${cy}`,
      `${x + w - inset},${y + h}`,
      `${x + inset},${y + h}`,
      `${x},${cy}`,
    ].join(' ')
    return <polygon points={points} {...props} />
  }
  if (elementType === 'shape' && shapeKind === 'star') {
    const outer = Math.min(w, h) / 2
    const inner = outer * 0.45
    const starPoints: string[] = []
    for (let index = 0; index < 10; index += 1) {
      const angle = -Math.PI / 2 + (index * Math.PI) / 5
      const radius = index % 2 === 0 ? outer : inner
      starPoints.push(`${cx + Math.cos(angle) * radius},${cy + Math.sin(angle) * radius}`)
    }
    return <polygon points={starPoints.join(' ')} {...props} />
  }
  return <rect x={x} y={y} width={w} height={h} rx={elementType === 'text' ? 4 : 8} {...props} />
}

/** 渲染单个流式生长节点虚影（40% 透明度虚线轮廓，绝不使用 data-element-id） */
function renderStreamingGhostNode(
  ghost: StreamingGhostNode,
  stroke: string,
  textColor: string,
): ReactNode {
  const { x, y } = ghost.position
  const { width: w, height: h } = ghost.size
  const cx = x + w / 2
  const cy = y + h / 2
  const outline = renderElementOutline(
    ghost.elementType,
    ghost.shapeKind,
    { x, y, width: w, height: h },
    {
      fill: 'none',
      stroke,
      strokeWidth: 1.75,
      strokeDasharray: '6 4',
    },
  )

  const label = ghost.text?.trim()
  const maxChars = Math.max(2, Math.min(24, Math.floor(Math.max(0, w - 16) / 11)))
  const displayLabel =
    label !== undefined && label !== ''
      ? label.length > maxChars
        ? `${label.slice(0, maxChars)}…`
        : label
      : ''
  const clipId = `ghost-clip-${ghost.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  return (
    <g
      key={ghost.key}
      data-role="streaming-ghost"
      ref={enterGhostNode}
      data-ghost-kind={ghost.elementType}
      data-ghost-key={ghost.key}
      opacity={0.4}
      pointerEvents="none"
    >
      {outline}
      {displayLabel !== '' && w > 12 && h > 8 && (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x={x + 4} y={y + 2} width={Math.max(1, w - 8)} height={Math.max(1, h - 4)} />
            </clipPath>
          </defs>
          <text
            x={cx}
            y={cy + 4}
            textAnchor="middle"
            fontSize={12}
            fill={textColor}
            clipPath={`url(#${clipId})`}
            pointerEvents="none"
          >
            {displayLabel}
          </text>
        </>
      )}
    </g>
  )
}

export function CanvasView({
  store,
  originX = 0,
  originY = 0,
  width = CANVAS_DEFAULT_WIDTH,
  height = CANVAS_DEFAULT_HEIGHT,
  onCanvasDoubleClick,
  onElementSelect,
  onSelectionChange,
  onElementMove,
  onElementsMove,
  onElementResize,
  onElementDoubleClick,
  onDeleteSelected,
  onConnect,
  onReconnect,
  showAttribution = false,
  attributions,
  attributionFilter = null,
  transientHighlight = null,
  interactionDisabled = false,
  activeCreateTool = 'select',
  onCreateAtPoint,
  plannedPreview = null,
  changeReceiptGlow = null,
  streamingGhosts = [],
  canvasTheme = DEFAULT_CANVAS_VISUAL_THEME,
  lod = 'near',
  viewportScale = 1,
  svgRefCallback,
  onContextDrop,
  contextHaloIds,
  onReflowScene,
  onEditScene,
  onSceneDetach,
  onSceneFrameMove,
  editingElementId,
  children,
}: CanvasViewProps) {
  const creationTraceRef = useCreationTrace(changeReceiptGlow?.createdIds)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const suppressNextBlankClickRef = useRef(false)
  const activeDropTargetRef = useRef<HTMLElement | null>(null)
  const snapshot = useCanvasSnapshot(store)

  const setActiveDropTarget = useCallback((next: HTMLElement | null) => {
    const prev = activeDropTargetRef.current
    if (prev === next) return
    prev?.removeAttribute('data-context-drop-active')
    next?.setAttribute('data-context-drop-active', 'true')
    activeDropTargetRef.current = next
  }, [])

  useEffect(() => {
    const clearDropHighlight = () => {
      activeDropTargetRef.current?.removeAttribute('data-context-drop-active')
      activeDropTargetRef.current = null
    }
    window.addEventListener('pointerup', clearDropHighlight)
    window.addEventListener('pointercancel', clearDropHighlight)
    window.addEventListener('blur', clearDropHighlight)
    return () => {
      window.removeEventListener('pointerup', clearDropHighlight)
      window.removeEventListener('pointercancel', clearDropHighlight)
      window.removeEventListener('blur', clearDropHighlight)
      clearDropHighlight()
    }
  }, [])
  type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'

  const [drag, setDrag] = useState<{
    readonly id: string
    readonly mode: 'move' | 'resize'
    readonly corner?: ResizeCorner
    readonly start: Point
    readonly original: CanvasElement
    readonly preview: { readonly position: Point; readonly size: Size }
    /** 多选整组拖拽时的同伴节点初始快照与预览位置 */
    readonly groupPeers?: Readonly<
      Record<string, { readonly original: CanvasElement; readonly position: Point }>
    >
    /** 拖拽开始时缓存的静止节点，避免每像素移动反复遍历全表 */
    readonly staticNodes?: readonly CanvasElement[]
  } | null>(null)

  // pointerup 可能早于下一帧。刷新合帧回调后立即读取最新几何，避免提交上一帧的位置。
  const dragRef = useRef<typeof drag>(null)
  const setPreview = useCallback((next: typeof drag) => {
    dragRef.current = next
    setDrag(next)
  }, [])

  const [frameDrag, setFrameDrag] = useState<{
    readonly sceneId: string
    readonly start: Point
    readonly delta: Point
    readonly children: Readonly<Record<string, { readonly position: Point; readonly size: Size }>>
    /** 夹取基准:只含真实子节点(空框回退场景句柄),不含 connector 的滞后投影包围盒 */
    readonly bounds: {
      readonly minX: number
      readonly minY: number
      readonly maxX: number
      readonly maxY: number
    }
  } | null>(null)

  const frameDragRef = useRef<typeof frameDrag>(null)
  const updateFrame = useCallback((next: typeof frameDrag) => {
    frameDragRef.current = next
    setFrameDrag(next)
  }, [])
  const [alignmentGuides, setAlignmentGuides] = useState<readonly AlignmentGuide[]>([])
  const [spacingGuides, setSpacingGuides] = useState<readonly SpacingGuideSegment[]>([])

  interface MarqueeState {
    readonly start: Point
    readonly current: Point
    readonly additive: boolean
  }

  const [marquee, setMarquee] = useState<MarqueeState | null>(null)
  /** 同步镜像框选态，避免高负载下同批次连续 pointerdown/pointermove/pointerup 读到旧闭包 */
  const marqueeRef = useRef<MarqueeState | null>(null)
  const updateMarquee = useCallback((next: MarqueeState | null) => {
    marqueeRef.current = next
    setMarquee(next)
  }, [])

  const [connect, setConnect] = useState<{
    readonly fromId: string
    readonly fromAnchor: ConnectSide
    readonly start: Point
    readonly current: Point
    readonly targetId?: string
    readonly targetAnchor?: ConnectSide
    readonly snappedPort?: boolean
  } | null>(null)

  const [reconnect, setReconnect] = useState<{
    readonly connectorId: string
    readonly endpoint: 'from' | 'to'
    readonly fixedNodeId: string
    readonly fixedAnchor: ConnectSide
    readonly fixedPoint: Point
    readonly current: Point
    readonly targetId?: string
    readonly targetAnchor?: ConnectSide
    readonly snappedPort?: boolean
  } | null>(null)

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [placementCursor, setPlacementCursor] = useState<Point | null>(null)
  // 指针移动经 rAF 合帧提交，避免高频触发重排
  const moveRafRef = useRef<number | null>(null)
  const pendingMoveActionRef = useRef<(() => void) | null>(null)

  const schedulePointerUpdate = useCallback((action: () => void) => {
    if (import.meta.env.MODE === 'test') {
      action()
      return
    }
    pendingMoveActionRef.current = action
    if (moveRafRef.current === null) {
      moveRafRef.current = window.requestAnimationFrame(() => {
        moveRafRef.current = null
        const run = pendingMoveActionRef.current
        pendingMoveActionRef.current = null
        run?.()
      })
    }
  }, [])

  const flushPendingPointerUpdate = useCallback(() => {
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current)
      moveRafRef.current = null
    }
    const run = pendingMoveActionRef.current
    pendingMoveActionRef.current = null
    run?.()
  }, [])

  useEffect(
    () => () => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current)
      }
    },
    [],
  )

  const setSvgNode = useCallback(
    (node: SVGSVGElement | null) => {
      svgRef.current = node
      svgRefCallback?.(node)
    },
    [svgRefCallback],
  )

  /** 统一更新选中集: 优先调用多选回调, 兼容旧版单选回调与直接挂载 Store 场景 */
  const applySelection = useCallback(
    (nextIds: readonly string[]) => {
      if (onSelectionChange !== undefined) {
        onSelectionChange(nextIds)
        return
      }
      if (nextIds.length === 0) {
        if (onElementSelect !== undefined) {
          onElementSelect(null)
        } else {
          store.setSelection([])
        }
        return
      }
      if (nextIds.length === 1 && onElementSelect !== undefined) {
        onElementSelect(nextIds[0] ?? null)
        return
      }
      store.setSelection(nextIds)
    },
    [onElementSelect, onSelectionChange, store],
  )

  const commitMoves = useCallback(
    (moves: readonly ElementMoveItem[]) => {
      if (moves.length === 0) return
      if (onElementsMove !== undefined) {
        onElementsMove(moves)
        return
      }
      if (moves.length === 1 && moves[0] !== undefined) {
        onElementMove?.(moves[0].id, moves[0].position)
        return
      }
      for (const item of moves) {
        onElementMove?.(item.id, item.position)
      }
    },
    [onElementMove, onElementsMove],
  )

  const gestureRect = useRef<DOMRect | null>(null)
  const invalidateRect = useCallback(() => {
    gestureRect.current = null
  }, [])
  useEffect(() => {
    window.addEventListener('wheel', invalidateRect, true)
    window.addEventListener('resize', invalidateRect)
    window.addEventListener('pointerup', invalidateRect)
    window.addEventListener('pointercancel', invalidateRect)
    return () => {
      window.removeEventListener('wheel', invalidateRect, true)
      window.removeEventListener('resize', invalidateRect)
      window.removeEventListener('pointerup', invalidateRect)
      window.removeEventListener('pointercancel', invalidateRect)
    }
  }, [invalidateRect])
  const toCanvasPoint = (
    event: ReactPointerEvent<SVGElement>,
    svg: SVGSVGElement | null,
    cached?: DOMRect | null,
  ): Point => {
    const rect = cached ?? svg?.getBoundingClientRect()
    const scaleX = rect && rect.width > 0 ? width / rect.width : 1
    const scaleY = rect && rect.height > 0 ? height / rect.height : 1
    return {
      x: originX + (event.clientX - (rect?.left ?? 0)) * scaleX,
      y: originY + (event.clientY - (rect?.top ?? 0)) * scaleY,
    }
  }

  const sidePoint = (element: CanvasElement, side: ConnectSide): Point =>
    computeAnchorPoint(element, side, {
      x: element.position.x + element.size.width / 2,
      y: element.position.y + element.size.height / 2,
    })

  const oppositeSide = (side: ConnectSide): ConnectSide => {
    switch (side) {
      case 'top':
        return 'bottom'
      case 'bottom':
        return 'top'
      case 'left':
        return 'right'
      case 'right':
        return 'left'
    }
  }

  const beginConnect = (
    event: ReactPointerEvent<SVGCircleElement>,
    element: CanvasElement,
    side: ConnectSide,
  ) => {
    if (onConnect === undefined || interactionDisabled) return
    event.stopPropagation()
    event.preventDefault()
    applySelection([element.id])
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    const start = sidePoint(element, side)
    setConnect({
      fromId: element.id,
      fromAnchor: side,
      start,
      current: start,
    })
  }

  const beginReconnect = (
    event: ReactPointerEvent<SVGCircleElement>,
    connector: ConnectorElement,
    endpoint: 'from' | 'to',
    handlePoint: Point,
  ) => {
    if (onReconnect === undefined || interactionDisabled) return
    const docMap = snapshot.document.elements
    const fixedNodeId = endpoint === 'to' ? connector.fromId : connector.toId
    const movingNodeId = endpoint === 'to' ? connector.toId : connector.fromId
    const fixedNode = docMap[fixedNodeId]
    const movingNode = docMap[movingNodeId]
    if (!fixedNode || fixedNode.type === 'connector' || fixedNode.type === 'scene') return

    event.stopPropagation()
    event.preventDefault()
    applySelection([connector.id])
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)

    const rawFixedAnchor = endpoint === 'to' ? connector.fromAnchor : connector.toAnchor
    const movingCenter =
      movingNode !== undefined
        ? {
            x: movingNode.position.x + movingNode.size.width / 2,
            y: movingNode.position.y + movingNode.size.height / 2,
          }
        : handlePoint
    const fixedAnchor: ConnectSide =
      rawFixedAnchor === 'top' ||
      rawFixedAnchor === 'right' ||
      rawFixedAnchor === 'bottom' ||
      rawFixedAnchor === 'left'
        ? rawFixedAnchor
        : resolveConnectorSide(fixedNode, 'auto', movingCenter)
    const fixedPoint = sidePoint(fixedNode, fixedAnchor)

    setReconnect({
      connectorId: connector.id,
      endpoint,
      fixedNodeId,
      fixedAnchor,
      fixedPoint,
      current: handlePoint,
    })
  }

  const isCreateMode =
    activeCreateTool !== 'select' && activeCreateTool !== 'pan' && onCreateAtPoint !== undefined

  const beginDrag = (event: ReactPointerEvent<SVGGElement>, element: CanvasElement) => {
    // 中键手势交给舞台平移，在选中节点和捕获指针前放行。
    if (interactionDisabled || isCreateMode || event.button !== 0) return
    // Shift+Click 交给 click 事件执行多选加减切换, 不启动拖拽或重置已有多选
    if (event.shiftKey) return

    if (
      element.type === 'connector' ||
      element.type === 'scene' ||
      (!onElementMove && !onElementsMove && !onElementResize)
    ) {
      return
    }
    event.stopPropagation()
    event.preventDefault()

    const selectedSetNow = new Set(snapshot.selectedIds)
    const isGroupMove = selectedSetNow.has(element.id) && snapshot.selectedIds.length > 1

    let groupPeers:
      Record<string, { readonly original: CanvasElement; readonly position: Point }> | undefined

    if (isGroupMove) {
      groupPeers = {}
      for (const selId of snapshot.selectedIds) {
        const peer = snapshot.document.elements[selId]
        if (peer !== undefined && peer.type !== 'connector' && peer.type !== 'scene') {
          groupPeers[selId] = { original: peer, position: peer.position }
        }
      }
    } else {
      applySelection([element.id])
    }

    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    const movingIds = new Set(
      groupPeers !== undefined && Object.keys(groupPeers).length > 1
        ? Object.keys(groupPeers)
        : [element.id],
    )
    const staticNodes = Object.values(snapshot.document.elements).filter(
      (el) => el.type !== 'connector' && el.type !== 'scene' && !movingIds.has(el.id),
    )
    setAlignmentGuides([])
    setSpacingGuides([])
    setDrag({
      id: element.id,
      mode: 'move',
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
      staticNodes,
      ...(groupPeers !== undefined && Object.keys(groupPeers).length > 1 ? { groupPeers } : {}),
    })
  }

  const beginResize = (
    event: ReactPointerEvent<SVGCircleElement>,
    element: CanvasElement,
    corner: ResizeCorner,
  ) => {
    if (!onElementResize || interactionDisabled || isCreateMode) return
    event.stopPropagation()
    event.preventDefault()
    applySelection([element.id])
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    setAlignmentGuides([])
    setSpacingGuides([])
    setDrag({
      id: element.id,
      mode: 'resize',
      corner,
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
    })
  }

  /** Frame 标题栏整体平移:独立手势,不污染既有 drag.preview 语义 */
  const beginFrameDrag = (event: ReactPointerEvent<SVGGElement>, sceneId: string) => {
    if (interactionDisabled || isCreateMode || event.button !== 0 || onSceneFrameMove === undefined)
      return
    event.stopPropagation()
    event.preventDefault()
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    const elements = snapshot.document.elements
    const children: Record<string, { position: Point; size: Size }> = {}
    for (const child of sceneFrameMoveElements(elements, sceneId)) {
      children[child.id] = { position: child.position, size: child.size }
    }
    const scene = elements[sceneId]
    if (scene !== undefined) children[scene.id] = { position: scene.position, size: scene.size }
    // 夹取只按真实子节点计算:scene 句柄天然覆盖整框,connector 的投影包围盒可能停留在旧位置
    const boxes = sceneFrameChildren(elements, sceneId).map((child) =>
      computeBoundingBox(child.position, child.size),
    )
    // 所有子节点解绑后的空 Frame 回退到场景句柄自身包围盒,避免空数组算出 ±Infinity
    const fallback =
      scene === undefined ? undefined : computeBoundingBox(scene.position, scene.size)
    const bounds =
      boxes.length === 0
        ? {
            minX: fallback?.x ?? 0,
            minY: fallback?.y ?? 0,
            maxX: (fallback?.x ?? 0) + (fallback?.width ?? 0),
            maxY: (fallback?.y ?? 0) + (fallback?.height ?? 0),
          }
        : {
            minX: Math.min(...boxes.map((box) => box.x)),
            minY: Math.min(...boxes.map((box) => box.y)),
            maxX: Math.max(...boxes.map((box) => box.x + box.width)),
            maxY: Math.max(...boxes.map((box) => box.y + box.height)),
          }
    suppressNextBlankClickRef.current = true
    updateFrame({
      sceneId,
      start: toCanvasPoint(event, svg),
      delta: { x: 0, y: 0 },
      children,
      bounds,
    })
  }

  const finishFrameDrag = () => {
    const frameDrag = frameDragRef.current
    if (frameDrag === null || onSceneFrameMove === undefined) return
    const { delta, children } = frameDrag
    if (delta.x === 0 && delta.y === 0) {
      suppressNextBlankClickRef.current = true
      updateFrame(null)
      return
    }
    const moves: ElementMoveItem[] = []
    for (const [id, entry] of Object.entries(children)) {
      const current = snapshot.document.elements[id]
      if (
        current === undefined ||
        current.position.x !== entry.position.x ||
        current.position.y !== entry.position.y
      ) {
        continue
      }
      moves.push({
        id,
        position: { x: entry.position.x + delta.x, y: entry.position.y + delta.y },
      })
    }
    suppressNextBlankClickRef.current = true
    updateFrame(null)
    if (moves.length > 0) onSceneFrameMove(moves)
  }

  const handleSvgPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (interactionDisabled || isCreateMode || event.button !== 0) return
    const target = event.target as Element
    const isBackground =
      target === event.currentTarget || target.getAttribute('data-role') === 'canvas-background'
    if (!isBackground) return

    const startPoint = toCanvasPoint(event, event.currentTarget)
    suppressNextBlankClickRef.current = false
    event.currentTarget.setPointerCapture?.(event.pointerId)
    updateMarquee({
      start: startPoint,
      current: startPoint,
      additive: event.shiftKey,
    })
  }

  // 允许元素自由延展到画板外宽广区域，同时防止坐标飞出可寻回范围
  const clampPosition = (position: Point, size: Size): Point => ({
    x: Math.min(Math.max(-WORLD_OVERFLOW_X, position.x), width + WORLD_OVERFLOW_X - size.width),
    y: Math.min(Math.max(-WORLD_OVERFLOW_Y, position.y), height + WORLD_OVERFLOW_Y - size.height),
  })

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!marqueeRef.current && !connect && !reconnect && !frameDrag && !isCreateMode && !drag)
      return
    const svg = event.currentTarget
    schedulePointerUpdate(() => {
      const activeMarquee = marqueeRef.current
      if (activeMarquee !== null) {
        const point = toCanvasPoint(event, svg, gestureRect.current)
        updateMarquee({
          ...activeMarquee,
          current: point,
        })
        return
      }

      if (connect !== null) {
        const point = toCanvasPoint(event, svg, gestureRect.current)
        const docElements = snapshot.document.elements
        const source = docElements[connect.fromId]
        const sourceCenter =
          source === undefined
            ? undefined
            : {
                x: source.position.x + source.size.width / 2,
                y: source.position.y + source.size.height / 2,
              }
        const orderedNodes = Object.values(docElements).filter(
          (el) => el.type !== 'connector' && el.type !== 'scene',
        )
        const match = findConnectTargetWithSnap(
          orderedNodes,
          point,
          connect.fromId,
          sourceCenter,
          oppositeSide(connect.fromAnchor),
        )
        setConnect({
          ...connect,
          current: point,
          ...(match !== null
            ? {
                targetId: match.target.id,
                targetAnchor: match.anchor,
                snappedPort: match.snappedPort,
              }
            : {
                targetId: undefined,
                targetAnchor: undefined,
                snappedPort: undefined,
              }),
        })
        return
      }

      if (reconnect !== null) {
        const point = toCanvasPoint(event, svg, gestureRect.current)
        const docElements = snapshot.document.elements
        const fixedNode = docElements[reconnect.fixedNodeId]
        const fixedCenter =
          fixedNode === undefined
            ? undefined
            : {
                x: fixedNode.position.x + fixedNode.size.width / 2,
                y: fixedNode.position.y + fixedNode.size.height / 2,
              }
        const orderedNodes = Object.values(docElements).filter(
          (el) => el.type !== 'connector' && el.type !== 'scene',
        )
        const match = findConnectTargetWithSnap(
          orderedNodes,
          point,
          reconnect.fixedNodeId,
          fixedCenter,
          oppositeSide(reconnect.fixedAnchor),
        )
        setReconnect({
          ...reconnect,
          current: point,
          ...(match !== null
            ? {
                targetId: match.target.id,
                targetAnchor: match.anchor,
                snappedPort: match.snappedPort,
              }
            : {
                targetId: undefined,
                targetAnchor: undefined,
                snappedPort: undefined,
              }),
        })
        return
      }

      if (frameDrag !== null) {
        const point = toCanvasPoint(event, svg, gestureRect.current)
        const { bounds } = frameDrag
        // 纵向至少给标题栏留出 padding + 标题高度:否则 Frame 顶到画布上边后标题与按钮会落到 y<0 抓不回来
        const titleReserve = SCENE_FRAME_PADDING + SCENE_FRAME_TITLE_HEIGHT
        updateFrame({
          ...frameDrag,
          delta: {
            x: Math.min(
              Math.max(-bounds.minX, point.x - frameDrag.start.x),
              Math.max(0, width - bounds.maxX),
            ),
            y: Math.min(
              Math.max(titleReserve - bounds.minY, point.y - frameDrag.start.y),
              Math.max(0, height - bounds.maxY),
            ),
          },
        })
        return
      }

      if (isCreateMode) {
        setPlacementCursor(toCanvasPoint(event, svg, gestureRect.current))
        return
      }

      if (drag === null) return
      const point = toCanvasPoint(event, svg, gestureRect.current)
      const rawDx = point.x - drag.start.x
      const rawDy = point.y - drag.start.y

      if (drag.mode === 'move') {
        const altKey = event.altKey
        // 命中测试与几何更新共用一帧，避免每次 pointermove 强制布局。
        const dropTarget = onContextDrop
          ? findContextDropTarget(event.clientX, event.clientY)
          : null
        setActiveDropTarget(dropTarget)
        if (dropTarget !== null) {
          setAlignmentGuides([])
          setSpacingGuides([])
        }
        if (drag.groupPeers !== undefined) {
          const peerEntries = Object.values(drag.groupPeers)
          const minX = Math.min(...peerEntries.map((item) => item.original.position.x))
          const minY = Math.min(...peerEntries.map((item) => item.original.position.y))
          const maxX = Math.max(
            ...peerEntries.map((item) => item.original.position.x + item.original.size.width),
          )
          const maxY = Math.max(
            ...peerEntries.map((item) => item.original.position.y + item.original.size.height),
          )

          let clampedDx = Math.min(
            Math.max(-WORLD_OVERFLOW_X - minX, rawDx),
            width + WORLD_OVERFLOW_X - maxX,
          )
          let clampedDy = Math.min(
            Math.max(-WORLD_OVERFLOW_Y - minY, rawDy),
            height + WORLD_OVERFLOW_Y - maxY,
          )

          const staticNodes = drag.staticNodes ?? []
          if (!altKey && staticNodes.length > 0) {
            const groupBox = {
              x: minX + clampedDx,
              y: minY + clampedDy,
              width: maxX - minX,
              height: maxY - minY,
            }
            const snap = computeSmartSnap(groupBox, staticNodes, width, height, alignmentGuides)
            const equalSnap = computeEqualSpacingSnap(groupBox, staticNodes, SNAP_THRESHOLD_PX)
            const alignDx = snap.guides.some((g) => g.axis === 'x')
              ? snap.snappedPosition.x - groupBox.x
              : null
            const alignDy = snap.guides.some((g) => g.axis === 'y')
              ? snap.snappedPosition.y - groupBox.y
              : null
            const useEqualX =
              equalSnap.dx !== null &&
              (alignDx === null || Math.abs(equalSnap.dx) <= Math.abs(alignDx))
            const useEqualY =
              equalSnap.dy !== null &&
              (alignDy === null || Math.abs(equalSnap.dy) <= Math.abs(alignDy))

            const snappedX = groupBox.x + (useEqualX ? equalSnap.dx! : (alignDx ?? 0))
            const snappedY = groupBox.y + (useEqualY ? equalSnap.dy! : (alignDy ?? 0))
            clampedDx = snappedX - minX
            clampedDy = snappedY - minY

            setAlignmentGuides(
              snap.guides.filter(
                (g) =>
                  (g.axis === 'x' && (!useEqualX || equalSnap.dx === alignDx)) ||
                  (g.axis === 'y' && (!useEqualY || equalSnap.dy === alignDy)),
              ),
            )
            setSpacingGuides(
              equalSnap.guides.filter(
                (g) => (g.axis === 'x' && useEqualX) || (g.axis === 'y' && useEqualY),
              ),
            )
          } else {
            setAlignmentGuides([])
            setSpacingGuides([])
          }

          const nextGroupPeers: Record<
            string,
            { readonly original: CanvasElement; readonly position: Point }
          > = {}
          for (const [peerId, entry] of Object.entries(drag.groupPeers)) {
            nextGroupPeers[peerId] = {
              original: entry.original,
              position: {
                x: entry.original.position.x + clampedDx,
                y: entry.original.position.y + clampedDy,
              },
            }
          }
          setPreview({
            ...drag,
            preview: {
              position: nextGroupPeers[drag.id]?.position ?? drag.original.position,
              size: drag.original.size,
            },
            groupPeers: nextGroupPeers,
          })
          return
        }

        let nextPos = clampPosition(
          { x: drag.original.position.x + rawDx, y: drag.original.position.y + rawDy },
          drag.original.size,
        )

        const staticNodes = drag.staticNodes ?? []
        if (!altKey && staticNodes.length > 0) {
          const movingBox = {
            x: nextPos.x,
            y: nextPos.y,
            width: drag.original.size.width,
            height: drag.original.size.height,
          }
          const snap = computeSmartSnap(movingBox, staticNodes, width, height, alignmentGuides)
          const equalSnap = computeEqualSpacingSnap(movingBox, staticNodes, SNAP_THRESHOLD_PX)
          const alignDx = snap.guides.some((g) => g.axis === 'x')
            ? snap.snappedPosition.x - movingBox.x
            : null
          const alignDy = snap.guides.some((g) => g.axis === 'y')
            ? snap.snappedPosition.y - movingBox.y
            : null
          const useEqualX =
            equalSnap.dx !== null &&
            (alignDx === null || Math.abs(equalSnap.dx) <= Math.abs(alignDx))
          const useEqualY =
            equalSnap.dy !== null &&
            (alignDy === null || Math.abs(equalSnap.dy) <= Math.abs(alignDy))

          nextPos = {
            x: movingBox.x + (useEqualX ? equalSnap.dx! : (alignDx ?? 0)),
            y: movingBox.y + (useEqualY ? equalSnap.dy! : (alignDy ?? 0)),
          }
          setAlignmentGuides(
            snap.guides.filter(
              (g) =>
                (g.axis === 'x' && (!useEqualX || equalSnap.dx === alignDx)) ||
                (g.axis === 'y' && (!useEqualY || equalSnap.dy === alignDy)),
            ),
          )
          setSpacingGuides(
            equalSnap.guides.filter(
              (g) => (g.axis === 'x' && useEqualX) || (g.axis === 'y' && useEqualY),
            ),
          )
        } else {
          setAlignmentGuides([])
          setSpacingGuides([])
        }

        setPreview({
          ...drag,
          preview: {
            position: nextPos,
            size: drag.original.size,
          },
        })
        return
      }

      const minSize = 24
      const original = drag.original
      let x = original.position.x
      let y = original.position.y
      let nextWidth = original.size.width
      let nextHeight = original.size.height
      if (drag.corner === 'nw' || drag.corner === 'sw') {
        nextWidth = Math.max(minSize, original.size.width - rawDx)
        x = original.position.x + (original.size.width - nextWidth)
      } else {
        nextWidth = Math.max(minSize, original.size.width + rawDx)
      }
      if (drag.corner === 'nw' || drag.corner === 'ne') {
        nextHeight = Math.max(minSize, original.size.height - rawDy)
        y = original.position.y + (original.size.height - nextHeight)
      } else {
        nextHeight = Math.max(minSize, original.size.height + rawDy)
      }
      x = Math.min(Math.max(-WORLD_OVERFLOW_X, x), width + WORLD_OVERFLOW_X - minSize)
      y = Math.min(Math.max(-WORLD_OVERFLOW_Y, y), height + WORLD_OVERFLOW_Y - minSize)
      nextWidth = Math.min(nextWidth, width + WORLD_OVERFLOW_X - x)
      nextHeight = Math.min(nextHeight, height + WORLD_OVERFLOW_Y - y)

      setPreview({
        ...drag,
        preview: { position: { x, y }, size: { width: nextWidth, height: nextHeight } },
      })
    })
  }

  const finishMarquee = (endPoint: Point) => {
    const activeMarquee = marqueeRef.current
    if (activeMarquee === null) return
    const movedDistance = Math.hypot(
      endPoint.x - activeMarquee.start.x,
      endPoint.y - activeMarquee.start.y,
    )
    if (movedDistance >= MARQUEE_MIN_DRAG_PX) {
      const box = {
        x: Math.min(activeMarquee.start.x, endPoint.x),
        y: Math.min(activeMarquee.start.y, endPoint.y),
        width: Math.abs(endPoint.x - activeMarquee.start.x),
        height: Math.abs(endPoint.y - activeMarquee.start.y),
      }
      const docElements = snapshot.document.elements
      const hitIds: string[] = []
      for (const elem of Object.values(docElements)) {
        if (elem.type === 'scene') continue
        if (elem.type === 'connector') {
          const fromEl = docElements[elem.fromId]
          const toEl = docElements[elem.toId]
          if (!fromEl || !toEl) continue
          const pts = routeEdge(elem, docElements)
          if (boxesIntersect(box, resolveConnectorPath(elem, pts).bbox)) {
            hitIds.push(elem.id)
          }
        } else if (boxesIntersect(box, computeBoundingBox(elem.position, elem.size))) {
          hitIds.push(elem.id)
        }
      }

      const nextSelection = activeMarquee.additive
        ? Array.from(new Set([...snapshot.selectedIds, ...hitIds]))
        : hitIds
      applySelection(nextSelection)
      suppressNextBlankClickRef.current = true
    }
    updateMarquee(null)
  }

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略未捕获指针释放异常
    }
    flushPendingPointerUpdate()
    invalidateRect()
    if (marqueeRef.current !== null) {
      finishMarquee(toCanvasPoint(event, event.currentTarget))
      return
    }

    if (connect !== null) {
      const point = toCanvasPoint(event, event.currentTarget)
      const docElements = snapshot.document.elements
      const source = docElements[connect.fromId]
      const sourceCenter =
        source === undefined
          ? undefined
          : {
              x: source.position.x + source.size.width / 2,
              y: source.position.y + source.size.height / 2,
            }
      const orderedNodes = Object.values(docElements).filter(
        (el) => el.type !== 'connector' && el.type !== 'scene',
      )
      const match = findConnectTargetWithSnap(
        orderedNodes,
        point,
        connect.fromId,
        sourceCenter,
        oppositeSide(connect.fromAnchor),
      )
      if (match !== null) {
        onConnect?.({
          fromId: connect.fromId,
          toId: match.target.id,
          fromAnchor: connect.fromAnchor,
          toAnchor: match.anchor,
        })
      }
      suppressNextBlankClickRef.current = true
      setConnect(null)
      return
    }

    if (reconnect !== null) {
      const point = toCanvasPoint(event, event.currentTarget)
      const docElements = snapshot.document.elements
      const fixedNode = docElements[reconnect.fixedNodeId]
      const fixedCenter =
        fixedNode === undefined
          ? undefined
          : {
              x: fixedNode.position.x + fixedNode.size.width / 2,
              y: fixedNode.position.y + fixedNode.size.height / 2,
            }
      const orderedNodes = Object.values(docElements).filter(
        (el) => el.type !== 'connector' && el.type !== 'scene',
      )
      const match = findConnectTargetWithSnap(
        orderedNodes,
        point,
        reconnect.fixedNodeId,
        fixedCenter,
        oppositeSide(reconnect.fixedAnchor),
      )
      if (match !== null) {
        onReconnect?.({
          connectorId: reconnect.connectorId,
          endpoint: reconnect.endpoint,
          targetId: match.target.id,
          targetAnchor: match.anchor,
        })
      }
      suppressNextBlankClickRef.current = true
      setReconnect(null)
      return
    }
    finishFrameDrag()
    const dropTarget =
      drag !== null && drag.mode === 'move' && onContextDrop !== undefined
        ? findContextDropTarget(event.clientX, event.clientY)
        : null
    setActiveDropTarget(null)
    if (dropTarget !== null && drag !== null && drag.mode === 'move') {
      // 松手位于上下文放置目标上方：元素回弹至原位置、零 Store 事务，回调上层追加引用 Chip（#198）
      dragRef.current = null
      const draggedIds = drag.groupPeers !== undefined ? Object.keys(drag.groupPeers) : [drag.id]
      setAlignmentGuides([])
      setSpacingGuides([])
      setDrag(null)
      suppressNextBlankClickRef.current = true
      window.setTimeout(() => {
        suppressNextBlankClickRef.current = false
      }, 0)
      onContextDrop?.(draggedIds)
      return
    }
    finishDrag()
  }

  const cancelPreview = useCallback(() => {
    pendingMoveActionRef.current = null
    flushPendingPointerUpdate()
    invalidateRect()
    updateMarquee(null)
    updateFrame(null)
    setConnect(null)
    setReconnect(null)
    setPlacementCursor(null)
    setPreview(null)
    setAlignmentGuides([])
    setSpacingGuides([])
    setActiveDropTarget(null)
  }, [
    flushPendingPointerUpdate,
    invalidateRect,
    updateMarquee,
    updateFrame,
    setPreview,
    setActiveDropTarget,
  ])
  const handlePointerCancel = () => {
    flushPendingPointerUpdate()
    invalidateRect()
    setActiveDropTarget(null)
    if (marqueeRef.current !== null) {
      updateMarquee(null)
      return
    }
    if (connect !== null) {
      setConnect(null)
      return
    }
    if (reconnect !== null) {
      setReconnect(null)
      return
    }
    updateFrame(null)
    finishDrag()
  }

  const finishDrag = () => {
    const latest = dragRef.current ?? drag
    dragRef.current = null
    setAlignmentGuides([])
    setSpacingGuides([])
    if (latest === null) return
    // 真实浏览器中 setPointerCapture 会把抬手后的合成 click 重定向到 <svg>，抑制空白分支误清空刚选中的节点
    suppressNextBlankClickRef.current = true

    if (latest.mode === 'move' && latest.groupPeers !== undefined) {
      const moves: ElementMoveItem[] = []
      for (const [peerId, entry] of Object.entries(latest.groupPeers)) {
        const current = snapshot.document.elements[peerId]
        const stale =
          current === undefined ||
          current.position.x !== entry.original.position.x ||
          current.position.y !== entry.original.position.y
        const moved =
          entry.position.x !== entry.original.position.x ||
          entry.position.y !== entry.original.position.y
        if (moved && !stale) {
          moves.push({ id: peerId, position: entry.position })
        }
      }
      if (moves.length > 0) {
        commitMoves(moves)
      }
      setDrag(null)
      return
    }

    const changed =
      latest.preview.position.x !== latest.original.position.x ||
      latest.preview.position.y !== latest.original.position.y ||
      latest.preview.size.width !== latest.original.size.width ||
      latest.preview.size.height !== latest.original.size.height
    // 拖拽期间元素可能已被撤销或 Agent 改过:此时不能拿拖拽开始时的几何覆盖新状态
    const current = snapshot.document.elements[latest.id]
    const stale =
      current === undefined ||
      current.position.x !== latest.original.position.x ||
      current.position.y !== latest.original.position.y ||
      current.size.width !== latest.original.size.width ||
      current.size.height !== latest.original.size.height

    if (changed && !stale) {
      if (latest.mode === 'move') {
        const sceneId = latest.original.sceneId
        const frame =
          sceneId === undefined
            ? undefined
            : collectSceneFrames(snapshot.document.elements).find(
                (item) => item.scene.id === sceneId,
              )
        const movedBox = {
          ...latest.preview.position,
          ...latest.preview.size,
        }
        // 判定必须用落库快照:displayMap 会随被拖节点一起扩张,永远判不出「拖出」
        if (
          onSceneDetach !== undefined &&
          sceneId !== undefined &&
          frame !== undefined &&
          !isInsideFrame(frame.box, movedBox)
        ) {
          onSceneDetach({ id: latest.id, position: latest.preview.position, sceneId })
        } else {
          onElementMove?.(latest.id, latest.preview.position)
        }
      } else {
        onElementResize?.(latest.id, latest.preview)
      }
    }
    setDrag(null)
  }

  useEffect(() => {
    if (connect === null && reconnect === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConnect(null)
        setReconnect(null)
      }
    }
    const onWindowPointerUp = (event: PointerEvent) => {
      // SVG 内的 pointerup 已有完整目标命中逻辑;这里只兜底 capture 失败/点在画布外
      if (
        event.target instanceof Element &&
        event.target.closest('[data-component="canvas-view"]') !== null
      ) {
        return
      }
      setConnect(null)
      setReconnect(null)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerup', onWindowPointerUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerup', onWindowPointerUp)
    }
  }, [connect, reconnect])

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      // 页面存在打开的模态弹窗时不处理画布快捷键(只看页面状态,不依赖焦点位置);
      // 焦点在输入控件或弹窗内时沿用既有规则跳过
      if (hasOpenModal() || isEditableFocusTarget(event.target)) return

      // Delete / Backspace 删除选中元素
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (onDeleteSelected === undefined || snapshot.selectedIds.length === 0) return
        event.preventDefault()
        onDeleteSelected(snapshot.selectedIds)
        return
      }

      if (
        event.key === 'Escape' &&
        (dragRef.current || marqueeRef.current || frameDragRef.current || connect || reconnect)
      ) {
        event.preventDefault()
        cancelPreview()
        suppressNextBlankClickRef.current = true
        return
      }
      // Escape 清空选中
      if (event.key === 'Escape') {
        if (snapshot.selectedIds.length > 0 && (onSelectionChange || onElementSelect)) {
          applySelection([])
        }
        return
      }

      // Ctrl/Cmd + A 全选可见元素
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        if (!onSelectionChange && !onElementSelect) return
        const allVisibleIds = Object.values(snapshot.document.elements)
          .filter((el) => el.type !== 'scene')
          .map((el) => el.id)
        if (allVisibleIds.length === 0) return
        event.preventDefault()
        applySelection(allVisibleIds)
        return
      }

      // 方向键像素级微调 (1px, Shift 加速 10px)
      if (
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight'
      ) {
        if ((!onElementsMove && !onElementMove) || snapshot.selectedIds.length === 0) return
        const step = event.shiftKey ? 10 : 1
        const deltaX = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
        const deltaY = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0

        const moves: ElementMoveItem[] = []
        for (const selId of snapshot.selectedIds) {
          const elem = snapshot.document.elements[selId]
          if (elem === undefined || elem.type === 'connector' || elem.type === 'scene') continue
          const clamped = {
            x: Math.min(
              Math.max(-WORLD_OVERFLOW_X, elem.position.x + deltaX),
              width + WORLD_OVERFLOW_X - elem.size.width,
            ),
            y: Math.min(
              Math.max(-WORLD_OVERFLOW_Y, elem.position.y + deltaY),
              height + WORLD_OVERFLOW_Y - elem.size.height,
            ),
          }
          if (clamped.x !== elem.position.x || clamped.y !== elem.position.y) {
            moves.push({ id: selId, position: clamped })
          }
        }
        if (moves.length > 0) {
          event.preventDefault()
          commitMoves(moves)
        }
      }
    }
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [
    applySelection,
    cancelPreview,
    connect,
    reconnect,
    commitMoves,
    height,
    onDeleteSelected,
    onElementMove,
    onElementSelect,
    onElementsMove,
    onSelectionChange,
    snapshot.document.elements,
    snapshot.selectedIds,
    width,
  ])

  const layoutElements = useLayoutElements(snapshot.document.elements)
  const { displayMap, nodes, connectors, backgrounds, frames } = useMemo(() => {
    const displayMap: Record<string, CanvasElement> = { ...layoutElements }
    if (drag !== null) {
      if (drag.groupPeers !== undefined) {
        for (const [peerId, entry] of Object.entries(drag.groupPeers)) {
          const current = displayMap[peerId]
          if (current !== undefined) {
            displayMap[peerId] = { ...current, position: entry.position } as CanvasElement
          }
        }
      } else {
        const current = displayMap[drag.id]
        if (current !== undefined) {
          displayMap[drag.id] = { ...current, ...drag.preview } as CanvasElement
        }
      }
    }
    if (frameDrag !== null) {
      for (const [id, entry] of Object.entries(frameDrag.children)) {
        const current = displayMap[id]
        if (current !== undefined) {
          displayMap[id] = {
            ...current,
            position: {
              x: entry.position.x + frameDrag.delta.x,
              y: entry.position.y + frameDrag.delta.y,
            },
          } as CanvasElement
        }
      }
    }
    const elements = Object.values(displayMap)
    const connectors = connectorPaintOrder(
      elements.filter((element) => element.type === 'connector'),
      displayMap,
    )
    const backgrounds = containers(elements)
    // 外框先画，内框随后画。按被包含的层数稳定排序，同层保留文档顺序。
    const panels = elements.filter((element) => backgrounds.has(element.id))
    const depth = new Map(
      panels.map((panel) => [
        panel.id,
        panels.filter((outer) => containsChild(outer, panel)).length,
      ]),
    )
    const nodeLayer = (element: CanvasElement): number => {
      if (element.type === 'image') return panels.length
      if (element.type === 'shape') return depth.get(element.id) ?? panels.length + 1
      return panels.length + 2
    }
    // 显式分层:背景图片永远在形状/文本之下,避免文档插入顺序导致标题被盖住
    const nodes = elements
      .filter((element) => element.type !== 'connector' && element.type !== 'scene')
      .sort((left, right) => nodeLayer(left) - nodeLayer(right))
    return { displayMap, connectors, nodes, backgrounds, frames: collectSceneFrames(displayMap) }
  }, [layoutElements, drag, frameDrag])
  const elementMap = displayMap
  // 指针捕获后的几何命中按实际绘制顺序反查，后创建的外框不能抢走内框和子卡的双击。
  const elementAtCanvasPoint = (point: Point): string | undefined => {
    let backgroundId: string | undefined
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const element = nodes[index]!
      const box = computeBoundingBox(element.position, element.size)
      if (
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height
      ) {
        if (!backgrounds.has(element.id)) return element.id
        backgroundId = element.id
        break
      }
    }
    return (
      findConnectorAtPoint(elementMap, connectors, point, 10, lod !== 'far')?.id ?? backgroundId
    )
  }
  const highlightedSet = useMemo(() => new Set(snapshot.highlightedIds), [snapshot.highlightedIds])
  const focusedId = snapshot.focusedId
  const selectedSet = useMemo(() => new Set(snapshot.selectedIds), [snapshot.selectedIds])
  // 瞬态高亮独立于归因透镜:先派生有效外环,再由有效集合决定是否弱化其余元素;
  // 仅剩 scene / 端点缺失的连线时视为无高亮,避免渲染 0 个外环却把全画布弱化为 0.25。
  const transientIds = new Set<string>()
  const transientRings: (
    | {
        readonly id: string
        readonly kind: 'connector'
        readonly pathD: string
      }
    | {
        readonly id: string
        readonly kind: 'box'
        readonly bbox: ReturnType<typeof computeBoundingBox>
      }
  )[] = []
  for (const id of transientHighlight?.ids ?? []) {
    if (transientIds.has(id)) continue
    const element = elementMap[id]
    if (element === undefined || element.type === 'scene') continue
    if (element.type === 'connector') {
      const from = elementMap[element.fromId]
      const to = elementMap[element.toId]
      // 两端缺失时 ElementView 不渲染连线,叠加层同样跳过,避免出现悬空高亮环
      if (from === undefined || to === undefined) continue
      transientIds.add(element.id)
      const transientPts = routeEdge(element, elementMap)
      transientRings.push({
        id: element.id,
        kind: 'connector',
        pathD: resolveConnectorPath(element, transientPts).d,
      })
      continue
    }
    transientIds.add(element.id)
    transientRings.push({
      id: element.id,
      kind: 'box',
      bbox: computeBoundingBox(element.position, element.size),
    })
  }
  const transientActive = transientRings.length > 0
  const transientRingColor =
    transientHighlight === null ? null : transientHighlightColor(transientHighlight.origin)

  const handleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (interactionDisabled) return
    if (isCreateMode) {
      const rect = svgRef.current?.getBoundingClientRect()
      const scaleX = rect && rect.width > 0 ? width / rect.width : 1
      const scaleY = rect && rect.height > 0 ? height / rect.height : 1
      setPlacementCursor(null)
      onCreateAtPoint?.({
        x: Math.round(originX + (event.clientX - (rect?.left ?? 0)) * scaleX),
        y: Math.round(originY + (event.clientY - (rect?.top ?? 0)) * scaleY),
      })
      return
    }
    if (!onElementSelect && !onSelectionChange) return
    const target = event.target as Element
    const group = target.closest('[data-element-id]')

    // 紧接拖拽/框选抬手后的浏览器合成空白 click 不应清空刚刚选中的元素
    if (group === null && suppressNextBlankClickRef.current) {
      suppressNextBlankClickRef.current = false
      return
    }
    suppressNextBlankClickRef.current = false

    const clickedId = group?.getAttribute('data-element-id') ?? null
    if (clickedId !== null && event.shiftKey) {
      const next = selectedSet.has(clickedId)
        ? snapshot.selectedIds.filter((item) => item !== clickedId)
        : [...snapshot.selectedIds, clickedId]
      applySelection(next)
      return
    }

    if (clickedId === null) {
      if (!event.shiftKey) {
        applySelection([])
      }
      return
    }

    applySelection([clickedId])
  }

  const dragHandlers = useRef({ beginDrag, beginFrameDrag, elementMap })
  useLayoutEffect(() => {
    dragHandlers.current = { beginDrag, beginFrameDrag, elementMap }
  })
  const startNode = useCallback((event: ReactPointerEvent<SVGGElement>) => {
    const id = event.currentTarget.getAttribute('data-element-id')
    const node = id ? dragHandlers.current.elementMap[id] : undefined
    if (node) dragHandlers.current.beginDrag(event, node)
  }, [])
  const startFrame = useCallback(
    (event: ReactPointerEvent<SVGGElement>, id: string) =>
      dragHandlers.current.beginFrameDrag(event, id),
    [],
  )
  const enterNode = useCallback(
    (event: ReactPointerEvent<SVGGElement>) =>
      setHoveredNodeId(event.currentTarget.getAttribute('data-hover-node-id')),
    [],
  )
  const leaveNode = useCallback((event: ReactPointerEvent<SVGGElement>) => {
    const id = event.currentTarget.getAttribute('data-hover-node-id')
    if (
      event.relatedTarget instanceof Element &&
      event.relatedTarget.closest('[data-hover-node-id]')?.getAttribute('data-hover-node-id') === id
    )
      return
    setHoveredNodeId((prev) => (prev === id ? null : prev))
  }, [])
  // 编辑器作为 children 挂载，双击与工具条触发的编辑都以当前编辑器为准。
  const editingId =
    editingElementId ??
    (isValidElement<{ point?: Point }>(children) && children.props.point
      ? Object.keys(elementMap).find(
          (id) => children.key === `${id}-${children.props.point?.x}-${children.props.point?.y}`,
        )
      : undefined)
  const handleDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (interactionDisabled) return
    const target = event.target as Element
    // 指针捕获会把抬手后的合成 dblclick 重定向到 <svg>(event.currentTarget);
    // 用命中测试还原指针下的真实元素。Frame 标题栏/重排按钮是纯展示叠加层,
    // 双击不应冒泡成画布「新建文本」。
    const frameTarget =
      target === event.currentTarget
        ? (elementAtPoint(event.clientX, event.clientY) ?? target)
        : target
    if (frameTarget.closest('[data-layer="scene-frames"]') !== null) return
    const rect = svgRef.current?.getBoundingClientRect()
    // jsdom 等无布局环境下 getBoundingClientRect 为零尺寸, 按 1:1 换算
    const scaleX = rect && rect.width > 0 ? width / rect.width : 1
    const scaleY = rect && rect.height > 0 ? height / rect.height : 1
    const point: Point = {
      x: originX + (event.clientX - (rect?.left ?? 0)) * scaleX,
      y: originY + (event.clientY - (rect?.top ?? 0)) * scaleY,
    }
    const group = target.closest('[data-element-id]')
    const isZeroLayoutBackground =
      target.getAttribute('data-role') === 'canvas-background' && (!rect || rect.width === 0)
    // 真实浏览器中指针捕获或选中覆盖层可能使双击落在非 [data-element-id] 节点上，回退到几何坐标命中节点/连线
    const hitId =
      group?.getAttribute('data-element-id') ??
      (!isZeroLayoutBackground ? (elementAtCanvasPoint(point) ?? null) : null)
    if (hitId !== null) {
      onElementDoubleClick?.(hitId)
      return
    }
    if (!onCanvasDoubleClick) return
    onCanvasDoubleClick(point)
  }

  const gestureCursor = interactionDisabled
    ? 'inherit'
    : drag?.mode === 'resize'
      ? drag.corner === 'nw' || drag.corner === 'se'
        ? 'nwse-resize'
        : 'nesw-resize'
      : frameDrag || drag
        ? 'grabbing'
        : connect || reconnect || marquee || isCreateMode
          ? 'crosshair'
          : undefined
  const ghostNodes = useMemo(() => {
    const map = new Map<string, CanvasElement>()
    for (const ghost of streamingGhosts) {
      if (ghost.kind !== 'node') continue
      const base = {
        id: ghost.key,
        position: ghost.position,
        size: ghost.size,
        text: ghost.text ?? '',
        style: {},
      }
      map.set(
        ghost.key,
        ghost.elementType === 'text'
          ? { ...base, type: 'text' }
          : { ...base, type: 'shape', shapeKind: ghost.shapeKind ?? 'rectangle' },
      )
    }
    return map
  }, [streamingGhosts])
  const marqueeRect =
    marquee !== null &&
    Math.hypot(marquee.current.x - marquee.start.x, marquee.current.y - marquee.start.y) >=
      MARQUEE_MIN_DRAG_PX
      ? {
          x: Math.min(marquee.start.x, marquee.current.x),
          y: Math.min(marquee.start.y, marquee.current.y),
          width: Math.abs(marquee.current.x - marquee.start.x),
          height: Math.abs(marquee.current.y - marquee.start.y),
        }
      : null

  // 分区底框先于连线绘制，内部节点与连线都不会被不透明填充遮住。
  const renderNode = (element: CanvasElement) => {
    const elemAttr = showAttribution ? attributions?.[element.id] : undefined
    const dimmed =
      showAttribution && attributionFilter !== null && elemAttr?.kind !== attributionFilter
    const transientDimmed = transientActive && !transientIds.has(element.id) && !dimmed
    return (
      <g
        key={element.id}
        data-hover-node-id={element.id}
        onPointerEnter={enterNode}
        onPointerLeave={leaveNode}
      >
        <ElementView
          backdrop={backgrounds.has(element.id)}
          element={element}
          elements={elementMap}
          highlighted={highlightedSet.has(element.id)}
          focused={focusedId === element.id}
          selected={selectedSet.has(element.id)}
          attribution={elemAttr}
          dimmed={dimmed}
          transientDimmed={transientDimmed}
          lod={lod}
          viewportScale={viewportScale}
          canvasTheme={canvasTheme}
          editing={editingId === element.id}
          onPointerDown={startNode}
        />
      </g>
    )
  }

  return (
    <div
      data-component="canvas-view"
      data-editing-element={editingId}
      style={{
        // 只在屏幕远景关闭离屏滤镜；导出克隆 SVG 时自然使用原有阴影。
        ['--canvas-shape-filter' as string]: lod === 'far' ? 'none' : undefined,
        position: 'relative',
        width,
        height,
        overflow: 'auto',
        background: canvasTheme.background,
        border: `1px solid ${canvasTheme.borderColor}`,
        borderRadius: 8,
      }}
    >
      <svg
        ref={setSvgNode}
        data-gesture={gestureCursor}
        width={width}
        height={height}
        viewBox={`${originX} ${originY} ${width} ${height}`}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onPointerDownCapture={(event) => {
          gestureRect.current = event.currentTarget.getBoundingClientRect()
        }}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={() => {
          if (isCreateMode) {
            pendingMoveActionRef.current = null
            setPlacementCursor(null)
          }
        }}
        style={{
          display: 'block',
          userSelect: 'none',
          cursor: gestureCursor,
        }}
      >
        {gestureCursor && (
          <style>
            {'[data-component="canvas-view"] svg[data-gesture] * {cursor:inherit!important}'}
          </style>
        )}
        <defs>
          {canvasTheme.pattern === 'dots' && (
            <pattern id="canvas-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1.15" fill={canvasTheme.patternColor} opacity="0.72" />
            </pattern>
          )}
          {canvasTheme.pattern === 'grid' && (
            <pattern id="canvas-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke={canvasTheme.patternColor}
                strokeWidth="1"
              />
            </pattern>
          )}
          {canvasTheme.pattern === 'cross' && (
            <pattern id="canvas-dot-grid" width="96" height="96" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 V 96 M 48 0 V 96 M 72 0 V 96 M 0 24 H 96 M 0 48 H 96 M 0 72 H 96"
                fill="none"
                stroke={canvasTheme.patternColor}
                strokeWidth="0.75"
              />
              <path
                d="M 96 0 L 0 0 0 96"
                fill="none"
                stroke={canvasTheme.patternStrongColor ?? canvasTheme.patternColor}
                strokeWidth="1"
              />
            </pattern>
          )}
          {canvasTheme.pattern === 'lines' && (
            <pattern id="canvas-dot-grid" width="28" height="28" patternUnits="userSpaceOnUse">
              <line
                x1="0"
                y1="28"
                x2="28"
                y2="28"
                stroke={canvasTheme.patternColor}
                strokeWidth="1"
              />
            </pattern>
          )}
        </defs>
        <rect
          data-role="canvas-background"
          x={originX}
          y={originY}
          width={width}
          height={height}
          fill={canvasTheme.background}
        />
        {canvasTheme.pattern !== 'none' && (
          <rect
            x={originX}
            y={originY}
            width={width}
            height={height}
            fill="url(#canvas-dot-grid)"
            pointerEvents="none"
          />
        )}
        <SceneFrameLayer
          frames={frames}
          canvasTheme={canvasTheme}
          // 平移/创建手势期间禁用重排:按钮同时消失,避免误触工具事务
          onReflowScene={interactionDisabled ? undefined : onReflowScene}
          onEditScene={interactionDisabled ? undefined : onEditScene}
          onFrameTitlePointerDown={onSceneFrameMove === undefined ? undefined : startFrame}
        />
        {backgrounds.size > 0 && (
          <g data-layer="backgrounds">
            {nodes.filter((n) => backgrounds.has(n.id)).map(renderNode)}
          </g>
        )}
        <g data-layer="connectors">
          {connectors.map((element) => {
            const elemAttr = showAttribution ? attributions?.[element.id] : undefined
            const dimmed =
              showAttribution && attributionFilter !== null && elemAttr?.kind !== attributionFilter
            const transientDimmed = transientActive && !transientIds.has(element.id) && !dimmed
            return (
              <ElementView
                key={element.id}
                element={element}
                elements={elementMap}
                highlighted={highlightedSet.has(element.id)}
                focused={focusedId === element.id}
                selected={selectedSet.has(element.id)}
                attribution={elemAttr}
                dimmed={dimmed}
                transientDimmed={transientDimmed}
                lod={lod}
                viewportScale={viewportScale}
                canvasTheme={canvasTheme}
                editing={editingId === element.id}
              />
            )
          })}
        </g>
        <g data-layer="nodes">{nodes.filter((n) => !backgrounds.has(n.id)).map(renderNode)}</g>
        {(connect !== null || reconnect !== null) &&
          (() => {
            const activeOp =
              connect !== null
                ? {
                    start: connect.start,
                    current: connect.current,
                    targetId: connect.targetId,
                    targetAnchor: connect.targetAnchor ?? oppositeSide(connect.fromAnchor),
                    snappedPort: connect.snappedPort ?? false,
                    validOrigin: elementMap[connect.fromId] !== undefined,
                  }
                : reconnect !== null
                  ? {
                      start: reconnect.fixedPoint,
                      current: reconnect.current,
                      targetId: reconnect.targetId,
                      targetAnchor: reconnect.targetAnchor ?? oppositeSide(reconnect.fixedAnchor),
                      snappedPort: reconnect.snappedPort ?? false,
                      validOrigin: elementMap[reconnect.fixedNodeId] !== undefined,
                    }
                  : null
            if (activeOp === null || !activeOp.validOrigin) return null
            const target =
              activeOp.targetId === undefined ? undefined : elementMap[activeOp.targetId]
            const end =
              target === undefined ? activeOp.current : sidePoint(target, activeOp.targetAnchor)
            return (
              <g data-role="connection-preview" pointerEvents="none">
                <line
                  x1={activeOp.start.x}
                  y1={activeOp.start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke="#2563eb"
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                />
                {target !== undefined && (
                  <>
                    <rect
                      x={target.position.x - 4}
                      y={target.position.y - 4}
                      width={target.size.width + 8}
                      height={target.size.height + 8}
                      rx={8}
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth={1.75}
                      strokeDasharray="4 3"
                    />
                    {CONNECT_SIDES.map((side) => {
                      const pt = sidePoint(target, side)
                      const isActive = side === activeOp.targetAnchor
                      return (
                        <circle
                          key={`target-port-${side}`}
                          data-role="target-connection-port"
                          data-anchor={side}
                          data-active={isActive ? 'true' : 'false'}
                          cx={pt.x}
                          cy={pt.y}
                          r={isActive ? 6 : 4}
                          fill={isActive ? '#2563eb' : '#ffffff'}
                          stroke="#2563eb"
                          strokeWidth={1.5}
                          opacity={isActive ? 1 : 0.72}
                        />
                      )
                    })}
                    <circle
                      data-role="target-anchor-snap"
                      data-anchor={activeOp.targetAnchor}
                      data-snapped={activeOp.snappedPort ? 'true' : 'false'}
                      cx={end.x}
                      cy={end.y}
                      r={10}
                      fill="rgba(37, 99, 235, 0.14)"
                      stroke="#2563eb"
                      strokeWidth={1.5}
                    />
                  </>
                )}
                <circle cx={activeOp.start.x} cy={activeOp.start.y} r={3.5} fill="#2563eb" />
              </g>
            )
          })()}
        <g data-layer="guides" pointerEvents="none">
          {alignmentGuides.map((guide, index) =>
            guide.axis === 'x' ? (
              <line
                key={`guide-x-${index}`}
                data-role="alignment-guide"
                data-axis="x"
                x1={guide.position}
                y1={guide.from}
                x2={guide.position}
                y2={guide.to}
                stroke="#ec4899"
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
            ) : (
              <line
                key={`guide-y-${index}`}
                data-role="alignment-guide"
                data-axis="y"
                x1={guide.from}
                y1={guide.position}
                x2={guide.to}
                y2={guide.position}
                stroke="#ec4899"
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
            ),
          )}
          <SpacingGuidesLayer guides={spacingGuides} />
        </g>
        <g data-layer="context-halo" pointerEvents="none">
          {contextHaloIds !== undefined &&
            contextHaloIds.length > 0 &&
            Array.from(new Set(contextHaloIds)).map((id) => {
              const element = elementMap[id]
              if (element === undefined) return null
              const haloStroke = canvasTheme.focusStroke ?? '#2563eb'
              if (element.type === 'connector') {
                const fromEl = elementMap[element.fromId]
                const toEl = elementMap[element.toId]
                if (fromEl === undefined || toEl === undefined) return null
                const pts = routeEdge(element, elementMap)
                return (
                  <path
                    key={`halo-${id}`}
                    data-role="context-halo"
                    data-halo-element-id={id}
                    d={resolveConnectorPath(element, pts).d}
                    fill="none"
                    stroke={haloStroke}
                    strokeWidth={3}
                    strokeDasharray="6 4"
                    strokeOpacity={0.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pointerEvents="none"
                  />
                )
              }
              return (
                <rect
                  key={`halo-${id}`}
                  data-role="context-halo"
                  data-halo-element-id={id}
                  x={element.position.x - 5}
                  y={element.position.y - 5}
                  width={element.size.width + 10}
                  height={element.size.height + 10}
                  rx={10}
                  fill={haloStroke}
                  fillOpacity={0.05}
                  stroke={haloStroke}
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  strokeOpacity={0.62}
                  pointerEvents="none"
                />
              )
            })}
        </g>
        {/* 悬停轮次 / 协作者的瞬态归因高亮:只读叠加层,导出时被净化 */}
        {transientActive && transientRingColor !== null && (
          <g data-layer="transient-highlight" pointerEvents="none">
            {transientRings.map((ring) =>
              ring.kind === 'connector' ? (
                <path
                  key={ring.id}
                  data-role="transient-highlight-ring"
                  data-transient-highlight-id={ring.id}
                  d={ring.pathD}
                  fill="none"
                  stroke={transientRingColor}
                  strokeWidth={8}
                  strokeOpacity={0.38}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : (
                <rect
                  key={ring.id}
                  data-role="transient-highlight-ring"
                  data-transient-highlight-id={ring.id}
                  x={ring.bbox.x - HIGHLIGHT_PADDING}
                  y={ring.bbox.y - HIGHLIGHT_PADDING}
                  width={ring.bbox.width + HIGHLIGHT_PADDING * 2}
                  height={ring.bbox.height + HIGHLIGHT_PADDING * 2}
                  rx={6}
                  fill="none"
                  stroke={transientRingColor}
                  strokeWidth={2.5}
                  strokeOpacity={0.9}
                />
              ),
            )}
          </g>
        )}
        <g data-layer="selection">
          {editingId === undefined &&
            hoveredNodeId !== null &&
            drag === null &&
            marquee === null &&
            connect === null &&
            reconnect === null &&
            !selectedSet.has(hoveredNodeId) &&
            (() => {
              const hovered = elementMap[hoveredNodeId]
              if (!hovered || hovered.type === 'connector' || hovered.type === 'scene') return null
              return (
                <g key={`hover-${hovered.id}`} data-hover-node-id={hovered.id}>
                  <rect
                    data-role="hover-outline"
                    x={hovered.position.x - 1}
                    y={hovered.position.y - 1}
                    width={hovered.size.width + 2}
                    height={hovered.size.height + 2}
                    rx={8}
                    fill="none"
                    stroke="#60a5fa"
                    strokeWidth={1.25}
                    strokeOpacity={0.75}
                    pointerEvents="none"
                  />
                  {onConnect !== undefined &&
                    !isCreateMode &&
                    !interactionDisabled &&
                    CONNECT_SIDES.map((side) => {
                      const pt = sidePoint(hovered, side)
                      return (
                        <circle
                          key={`hover-port-${side}`}
                          data-role="hover-connection-port"
                          data-anchor={side}
                          data-hover-node-id={hovered.id}
                          cx={pt.x}
                          cy={pt.y}
                          r={lod === 'far' ? Math.min(11, 5 / viewportScale) : 5}
                          fill="#ffffff"
                          stroke="#3b82f6"
                          strokeWidth={1.75}
                          style={{ cursor: 'crosshair' }}
                          onPointerEnter={() => setHoveredNodeId(hovered.id)}
                          onPointerLeave={(event) => {
                            const related = event.relatedTarget
                            if (
                              related instanceof Element &&
                              related.closest(`[data-hover-node-id="${hovered.id}"]`) !== null
                            ) {
                              return
                            }
                            setHoveredNodeId((prev) => (prev === hovered.id ? null : prev))
                          }}
                          onPointerDown={(event) => beginConnect(event, hovered, side)}
                          onClick={(event) => event.stopPropagation()}
                        />
                      )
                    })}
                </g>
              )
            })()}
          {!interactionDisabled &&
            editingId === undefined &&
            [...selectedSet].map((id) => {
              const element = elementMap[id]
              if (element === undefined || element.type === 'scene') return null

              if (element.type === 'connector') {
                const fromEl = elementMap[element.fromId]
                const toEl = elementMap[element.toId]
                if (!fromEl || !toEl) return null
                const pts = routeEdge(element, elementMap)
                const geom = resolveConnectorPath(element, pts)
                const d = geom.d
                const startPt = pts[0]
                const endPt = pts.at(-1)
                const singleConnectorSelected = selectedSet.size === 1
                const canReconnect = singleConnectorSelected && onReconnect !== undefined
                const showAddLabelPill =
                  singleConnectorSelected &&
                  !(element.text ?? '').trim() &&
                  onElementDoubleClick !== undefined &&
                  reconnect === null
                const midPt = showAddLabelPill ? geom.mid : null
                return (
                  <g key={id} data-role="connector-selection-overlay">
                    <path
                      d={d}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth={6}
                      strokeOpacity={0.22}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="none"
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke="#2563eb"
                      strokeWidth={1.75}
                      strokeDasharray="5 4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      pointerEvents="none"
                    />
                    {startPt !== undefined &&
                      (canReconnect ? (
                        <g>
                          <circle
                            data-role="connector-reconnect-handle"
                            data-endpoint="from"
                            cx={startPt.x}
                            cy={startPt.y}
                            r={6.5}
                            fill="#ffffff"
                            stroke="#2563eb"
                            strokeWidth={2}
                            style={{ cursor: 'grab' }}
                            onPointerDown={(event) =>
                              beginReconnect(event, element, 'from', startPt)
                            }
                            onClick={(event) => event.stopPropagation()}
                          />
                          <circle
                            cx={startPt.x}
                            cy={startPt.y}
                            r={2.2}
                            fill="#2563eb"
                            pointerEvents="none"
                          />
                        </g>
                      ) : (
                        <circle
                          cx={startPt.x}
                          cy={startPt.y}
                          r={4.5}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={2}
                          pointerEvents="none"
                        />
                      ))}
                    {endPt !== undefined &&
                      (canReconnect ? (
                        <g>
                          <circle
                            data-role="connector-reconnect-handle"
                            data-endpoint="to"
                            cx={endPt.x}
                            cy={endPt.y}
                            r={6.5}
                            fill="#ffffff"
                            stroke="#2563eb"
                            strokeWidth={2}
                            style={{ cursor: 'grab' }}
                            onPointerDown={(event) => beginReconnect(event, element, 'to', endPt)}
                            onClick={(event) => event.stopPropagation()}
                          />
                          <circle
                            cx={endPt.x}
                            cy={endPt.y}
                            r={2.2}
                            fill="#2563eb"
                            pointerEvents="none"
                          />
                        </g>
                      ) : (
                        <circle
                          cx={endPt.x}
                          cy={endPt.y}
                          r={4.5}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={2}
                          pointerEvents="none"
                        />
                      ))}
                    {midPt !== null && (
                      <g
                        data-role="connector-add-label"
                        data-testid="connector-add-label-btn"
                        transform={`translate(${midPt.x}, ${midPt.y})`}
                        style={{ cursor: 'pointer' }}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation()
                          onElementDoubleClick?.(element.id)
                        }}
                      >
                        <rect
                          x={-28}
                          y={-11}
                          width={56}
                          height={22}
                          rx={11}
                          fill={canvasTheme.connectorLabelBg}
                          stroke={canvasTheme.focusStroke ?? '#2563eb'}
                          strokeWidth={1.4}
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={600}
                          fill={canvasTheme.connectorLabelText}
                        >
                          + 标签
                        </text>
                      </g>
                    )}
                  </g>
                )
              }

              const { x, y } = element.position
              const { width: w, height: h } = element.size
              const singleSelected = selectedSet.size === 1
              return (
                <g key={id} data-role="selection-overlay">
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={4}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                  {singleSelected &&
                    onElementResize !== undefined &&
                    (
                      [
                        ['nw', x, y],
                        ['ne', x + w, y],
                        ['sw', x, y + h],
                        ['se', x + w, y + h],
                      ] as const
                    ).map(([corner, cx, cy]) => (
                      <circle
                        key={corner}
                        data-role="resize-handle"
                        data-corner={corner}
                        cx={cx}
                        cy={cy}
                        r={lod === 'far' ? Math.min(11, 5 / viewportScale) : 5}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={1.5}
                        style={{
                          cursor:
                            corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                        }}
                        onPointerDown={(event) => beginResize(event, element, corner)}
                        onClick={(event) => event.stopPropagation()}
                      />
                    ))}
                  {singleSelected &&
                    onConnect !== undefined &&
                    (['top', 'right', 'bottom', 'left'] as const).map((side) => {
                      const point = sidePoint(element, side)
                      return (
                        <circle
                          key={side}
                          data-role="connection-port"
                          data-anchor={side}
                          cx={point.x}
                          cy={point.y}
                          r={lod === 'far' ? Math.min(11, 5 / viewportScale) : 5}
                          fill="#ffffff"
                          stroke="#2563eb"
                          strokeWidth={1.5}
                          style={{ cursor: 'crosshair' }}
                          onPointerDown={(event) => beginConnect(event, element, side)}
                          onClick={(event) => event.stopPropagation()}
                        />
                      )
                    })}
                </g>
              )
            })}
          {marqueeRect !== null && (
            <rect
              data-role="marquee-box"
              x={marqueeRect.x}
              y={marqueeRect.y}
              width={marqueeRect.width}
              height={marqueeRect.height}
              rx={3}
              fill="rgba(37, 99, 235, 0.08)"
              stroke="#2563eb"
              strokeWidth={1.25}
              strokeDasharray="5 3"
              pointerEvents="none"
            />
          )}
        </g>
        {streamingGhosts.length > 0 && (
          <g data-layer="streaming-ghosts" pointerEvents="none">
            {streamingGhosts.map((ghost) => {
              const stroke = canvasTheme.focusStroke ?? '#2563eb'
              const fill = canvasTheme.textColor
              if (ghost.kind === 'connector') {
                const endpoint = (key: unknown, point: Point) => {
                  if (typeof key === 'string') return ghostNodes.get(key) ?? elementMap[key]
                  return Object.values(elementMap).find(
                    (node) =>
                      node.type !== 'connector' &&
                      node.type !== 'scene' &&
                      node.position.x + node.size.width / 2 === point.x &&
                      node.position.y + node.size.height / 2 === point.y,
                  )
                }
                const from = endpoint('fromKey' in ghost ? ghost.fromKey : null, ghost.fromPoint)
                const to = endpoint('toKey' in ghost ? ghost.toKey : null, ghost.toPoint)
                const points =
                  from && to
                    ? computeConnectorPathPoints(from, to)
                    : [ghost.fromPoint, ghost.toPoint]
                return (
                  <g
                    key={ghost.key}
                    data-role="streaming-ghost"
                    data-ghost-kind="connector"
                    data-ghost-key={ghost.key}
                    opacity={0.4}
                    pointerEvents="none"
                  >
                    <path
                      d={roundedPolylinePath(points)}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={1.75}
                      ref={drawGhostEdge}
                      pathLength={1}
                      strokeDasharray="1"
                    />
                  </g>
                )
              }
              return renderStreamingGhostNode(ghost, stroke, fill)
            })}
          </g>
        )}
        {changeReceiptGlow !== null && changeReceiptGlow.active && (
          <g data-layer="change-receipt-glow" pointerEvents="none">
            <g
              ref={creationTraceRef}
              data-role="creation-traces"
              fill="none"
              stroke={canvasTheme.focusStroke ?? '#2563eb'}
              strokeWidth={3}
              strokeLinecap="round"
            />
            {changeReceiptGlow.createdIds.map((id) => {
              const elem = elementMap[id]
              if (!elem || elem.type === 'connector' || elem.type === 'scene') return null
              return (
                <rect
                  key={`glow-create-${id}`}
                  className="change-receipt-glow-rect is-created"
                  data-glow-kind="created"
                  data-element-target={id}
                  x={elem.position.x - 4}
                  y={elem.position.y - 4}
                  width={elem.size.width + 8}
                  height={elem.size.height + 8}
                  rx={8}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth={2.5}
                />
              )
            })}
            {changeReceiptGlow.updatedIds.map((id) => {
              const elem = elementMap[id]
              if (!elem || elem.type === 'connector' || elem.type === 'scene') return null
              return (
                <rect
                  key={`glow-update-${id}`}
                  className="change-receipt-glow-rect is-updated"
                  data-glow-kind="updated"
                  data-element-target={id}
                  x={elem.position.x - 4}
                  y={elem.position.y - 4}
                  width={elem.size.width + 8}
                  height={elem.size.height + 8}
                  rx={8}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2.5}
                />
              )
            })}
            {changeReceiptGlow.deletedBoxes.map((box) => (
              <rect
                key={`glow-delete-${box.id}`}
                className="change-receipt-glow-rect is-deleted"
                data-glow-kind="deleted"
                data-element-target={box.id}
                x={box.x - 4}
                y={box.y - 4}
                width={box.width + 8}
                height={box.height + 8}
                rx={8}
                fill="rgba(239, 68, 68, 0.08)"
                stroke="#ef4444"
                strokeWidth={2}
                strokeDasharray="6 4"
              />
            ))}
          </g>
        )}
        {plannedPreview !== null &&
          plannedPreview.deletes.length > 0 &&
          (() => {
            const deleteTargets = plannedPreview.deletes
              .filter((item) => item.type !== 'connector')
              .map((item) => elementMap[item.id])
              .filter(
                (elem): elem is CanvasElement => elem !== undefined && elem.type !== 'connector',
              )
            const nonSceneTargets = deleteTargets.filter((elem) => elem.type !== 'scene')
            const boxTargets = nonSceneTargets.length > 0 ? nonSceneTargets : deleteTargets
            if (boxTargets.length === 0) return null
            let minX = Infinity
            let minY = Infinity
            let maxX = -Infinity
            let maxY = -Infinity
            for (const elem of boxTargets) {
              minX = Math.min(minX, elem.position.x)
              minY = Math.min(minY, elem.position.y)
              maxX = Math.max(maxX, elem.position.x + elem.size.width)
              maxY = Math.max(maxY, elem.position.y + elem.size.height)
            }
            const pad = 8
            return (
              <g data-layer="dry-run-preview" pointerEvents="none">
                <rect
                  data-testid="delete-guard-union-box"
                  x={minX - pad}
                  y={minY - pad}
                  width={maxX - minX + pad * 2}
                  height={maxY - minY + pad * 2}
                  rx={10}
                  fill="rgba(239, 68, 68, 0.08)"
                  stroke="#ef4444"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                />
              </g>
            )
          })()}
        {isCreateMode &&
          placementCursor !== null &&
          (() => {
            const previewSize = activeCreateTool === 'text' ? DEFAULT_TEXT_SIZE : DEFAULT_SHAPE_SIZE
            const previewOrigin = {
              x: Math.max(
                originX,
                Math.min(
                  originX + width - previewSize.width,
                  Math.round(placementCursor.x - previewSize.width / 2),
                ),
              ),
              y: Math.max(
                originY,
                Math.min(
                  originY + height - previewSize.height,
                  Math.round(placementCursor.y - previewSize.height / 2),
                ),
              ),
            }
            const outlineType = activeCreateTool === 'text' ? 'text' : 'shape'
            const outlineKind = activeCreateTool === 'text' ? undefined : activeCreateTool
            const focusStroke = canvasTheme.focusStroke ?? '#2563eb'
            return (
              <g data-layer="create-placement-preview" pointerEvents="none" opacity={0.75}>
                {renderElementOutline(
                  outlineType,
                  outlineKind,
                  {
                    x: previewOrigin.x,
                    y: previewOrigin.y,
                    width: previewSize.width,
                    height: previewSize.height,
                  },
                  {
                    fill: `${focusStroke}18`,
                    stroke: focusStroke,
                    strokeWidth: 1.75,
                    strokeDasharray: '6 4',
                  },
                )}
              </g>
            )
          })()}
      </svg>
      {/* 原点变化时只移动容器，避免重挂载编辑器丢失焦点和未提交的草稿。 */}
      {children != null && (
        <div
          style={{
            position: 'absolute',
            left: -originX,
            top: -originY,
            width: 0,
            height: 0,
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}
