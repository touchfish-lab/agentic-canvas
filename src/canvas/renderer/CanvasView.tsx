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

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type { AnchorPosition, CanvasElement, Point, ShapeKind, Size } from '../../shared/element'
import type { PlannedChanges } from '../../shared/tool-protocol'
import {
  computeAnchorPoint,
  computeBoundingBox,
  computeConnectorPathPoints,
  resolveConnectorSide,
} from '../../shared/geometry'
import type { CanvasStore } from '../../shared/store'
import type { AttributionKind, ElementAttribution } from '../attribution'
import { hasOpenModal } from '../interactions/modalGuard'
import { connectorBoundingBoxFromPoints, roundedPolylinePath } from './connectorPath'
import { ElementView } from './ElementView'
import { DEFAULT_CANVAS_VISUAL_THEME, type CanvasVisualTheme } from './theme'
import { useCanvasSnapshot } from './useCanvasSnapshot'

const CANVAS_DEFAULT_WIDTH = 1600
const CANVAS_DEFAULT_HEIGHT = 1000
const SNAP_THRESHOLD_PX = 5
const MARQUEE_MIN_DRAG_PX = 3
/** 允许元素向画板外延展的自由空间边界，消除撞上 1200×800 空气墙的束缚感 */
const WORLD_OVERFLOW_X = 2400
const WORLD_OVERFLOW_Y = 1600
/** 连线端口相对元素边界的外移距离，与 4 角缩放方块视觉分离 */
const CONNECTION_PORT_OFFSET = 9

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

export interface CanvasViewProps {
  /** 画布 store 实例 */
  readonly store: CanvasStore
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
  /** 是否开启归因着色角标 */
  readonly showAttribution?: boolean
  /** 元素归因字典(开启归因着色时传入) */
  readonly attributions?: Readonly<Record<string, ElementAttribution>>
  /** 按归因类别聚焦筛选(不匹配的元素半透明弱化) */
  readonly attributionFilter?: AttributionKind | null
  /** 视口平移等外部手势激活时禁用画布内部指针捕获 */
  readonly interactionDisabled?: boolean
  /** 当前画布激活的快捷工具模式 */
  readonly activeCreateTool?: 'select' | 'pan' | 'text' | ShapeKind
  /** 处于创建工具模式时点击空白画布坐标的回调 */
  readonly onCreateAtPoint?: (point: Point) => void
  /** Dry-Run 预览计划变更(在用户确认前以半透明叠加层展示) */
  readonly plannedPreview?: PlannedChanges | null
  /** 画布视觉主题配置（缺省时使用默认亮色主题） */
  readonly canvasTheme?: CanvasVisualTheme
  /** 暴露内部 SVG 节点引用供导出能力读取 */
  readonly svgRefCallback?: (svg: SVGSVGElement | null) => void
  /** 叠加层(行内文本编辑器等), 渲染在画布容器内、SVG 之上 */
  readonly children?: ReactNode
}

function isEditableFocusTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'),
  )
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
        if (absDiff <= SNAP_THRESHOLD_PX && (bestDx === null || absDiff < Math.abs(bestDx))) {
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
        if (absDiff <= SNAP_THRESHOLD_PX && (bestDy === null || absDiff < Math.abs(bestDy))) {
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

export function CanvasView({
  store,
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
  showAttribution = false,
  attributions,
  attributionFilter = null,
  interactionDisabled = false,
  activeCreateTool = 'select',
  onCreateAtPoint,
  plannedPreview = null,
  canvasTheme = DEFAULT_CANVAS_VISUAL_THEME,
  svgRefCallback,
  children,
}: CanvasViewProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const suppressNextBlankClickRef = useRef(false)
  const snapshot = useCanvasSnapshot(store)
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
  } | null>(null)

  const [alignmentGuides, setAlignmentGuides] = useState<readonly AlignmentGuide[]>([])

  const [marquee, setMarquee] = useState<{
    readonly start: Point
    readonly current: Point
    readonly additive: boolean
  } | null>(null)

  const [connect, setConnect] = useState<{
    readonly fromId: string
    readonly fromAnchor: ConnectSide
    readonly start: Point
    readonly current: Point
    readonly targetId?: string
  } | null>(null)

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  // 拖拽开始时缓存静止节点，避免每像素移动反复遍历全表；指针移动经 rAF 合帧提交
  const staticNodesRef = useRef<readonly CanvasElement[]>([])
  const moveRafRef = useRef<number | null>(null)
  const pendingMoveActionRef = useRef<(() => void) | null>(null)

  const schedulePointerUpdate = useCallback((action: () => void) => {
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

  const toCanvasPoint = (
    event: ReactPointerEvent<SVGElement>,
    svg: SVGSVGElement | null,
  ): Point => {
    const rect = svg?.getBoundingClientRect()
    const scaleX = rect && rect.width > 0 ? width / rect.width : 1
    const scaleY = rect && rect.height > 0 ? height / rect.height : 1
    return {
      x: (event.clientX - (rect?.left ?? 0)) * scaleX,
      y: (event.clientY - (rect?.top ?? 0)) * scaleY,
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

  const nodeAtPoint = (point: Point, ignoreId: string): CanvasElement | undefined => {
    const candidates = Object.values(snapshot.document.elements).filter(
      (element) =>
        element.type !== 'connector' && element.type !== 'scene' && element.id !== ignoreId,
    )
    // 后绘制的节点覆盖前面的;倒序命中
    for (let index = candidates.length - 1; index >= 0; index -= 1) {
      const element = candidates[index]
      if (element === undefined) continue
      const box = computeBoundingBox(element.position, element.size)
      if (
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height
      ) {
        return element
      }
    }
    return undefined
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

  const beginDrag = (event: ReactPointerEvent<SVGGElement>, element: CanvasElement) => {
    if (interactionDisabled) return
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
    staticNodesRef.current = Object.values(snapshot.document.elements).filter(
      (el) => el.type !== 'connector' && el.type !== 'scene' && !movingIds.has(el.id),
    )
    setAlignmentGuides([])
    setDrag({
      id: element.id,
      mode: 'move',
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
      ...(groupPeers !== undefined && Object.keys(groupPeers).length > 1 ? { groupPeers } : {}),
    })
  }

  const beginResize = (
    event: ReactPointerEvent<SVGRectElement>,
    element: CanvasElement,
    corner: ResizeCorner,
  ) => {
    if (!onElementResize || interactionDisabled) return
    event.stopPropagation()
    event.preventDefault()
    applySelection([element.id])
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    setAlignmentGuides([])
    setDrag({
      id: element.id,
      mode: 'resize',
      corner,
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
    })
  }

  const isCreateMode =
    activeCreateTool !== 'select' && activeCreateTool !== 'pan' && onCreateAtPoint !== undefined

  const handleSvgPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (interactionDisabled || isCreateMode || event.button !== 0) return
    const target = event.target as Element
    const isBackground =
      target === event.currentTarget || target.getAttribute('data-role') === 'canvas-background'
    if (!isBackground) return

    const startPoint = toCanvasPoint(event, event.currentTarget)
    suppressNextBlankClickRef.current = false
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setMarquee({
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
    const svg = event.currentTarget
    if (marquee !== null) {
      const point = toCanvasPoint(event, svg)
      schedulePointerUpdate(() => {
        setMarquee((prev) => (prev === null ? null : { ...prev, current: point }))
      })
      return
    }

    if (connect !== null) {
      const point = toCanvasPoint(event, svg)
      const target = nodeAtPoint(point, connect.fromId)
      schedulePointerUpdate(() => {
        setConnect((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                current: point,
                targetId: target?.id,
              },
        )
      })
      return
    }

    if (drag === null) return
    const point = toCanvasPoint(event, svg)
    const altKey = event.altKey
    const rawDx = point.x - drag.start.x
    const rawDy = point.y - drag.start.y

    if (drag.mode === 'move') {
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

        const staticNodes = staticNodesRef.current
        let nextGuides: readonly AlignmentGuide[] = []
        if (!altKey && staticNodes.length > 0) {
          const groupBox = {
            x: minX + clampedDx,
            y: minY + clampedDy,
            width: maxX - minX,
            height: maxY - minY,
          }
          const snap = computeSmartSnap(groupBox, staticNodes, width, height)
          clampedDx = snap.snappedPosition.x - minX
          clampedDy = snap.snappedPosition.y - minY
          nextGuides = snap.guides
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
        schedulePointerUpdate(() => {
          setAlignmentGuides(nextGuides)
          setDrag((prev) =>
            prev === null
              ? null
              : {
                  ...prev,
                  preview: {
                    position: nextGroupPeers[prev.id]?.position ?? prev.original.position,
                    size: prev.original.size,
                  },
                  groupPeers: nextGroupPeers,
                },
          )
        })
        return
      }

      let nextPos = clampPosition(
        { x: drag.original.position.x + rawDx, y: drag.original.position.y + rawDy },
        drag.original.size,
      )

      const staticNodes = staticNodesRef.current
      let nextGuides: readonly AlignmentGuide[] = []
      if (!altKey && staticNodes.length > 0) {
        const snap = computeSmartSnap(
          {
            x: nextPos.x,
            y: nextPos.y,
            width: drag.original.size.width,
            height: drag.original.size.height,
          },
          staticNodes,
          width,
          height,
        )
        nextPos = snap.snappedPosition
        nextGuides = snap.guides
      }

      schedulePointerUpdate(() => {
        setAlignmentGuides(nextGuides)
        setDrag((prev) =>
          prev === null
            ? null
            : {
                ...prev,
                preview: {
                  position: nextPos,
                  size: prev.original.size,
                },
              },
        )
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

    schedulePointerUpdate(() => {
      setDrag((prev) =>
        prev === null
          ? null
          : {
              ...prev,
              preview: { position: { x, y }, size: { width: nextWidth, height: nextHeight } },
            },
      )
    })
  }

  const finishMarquee = (endPoint: Point) => {
    if (marquee === null) return
    const movedDistance = Math.hypot(endPoint.x - marquee.start.x, endPoint.y - marquee.start.y)
    if (movedDistance >= MARQUEE_MIN_DRAG_PX) {
      const box = {
        x: Math.min(marquee.start.x, endPoint.x),
        y: Math.min(marquee.start.y, endPoint.y),
        width: Math.abs(endPoint.x - marquee.start.x),
        height: Math.abs(endPoint.y - marquee.start.y),
      }
      const docElements = snapshot.document.elements
      const hitIds: string[] = []
      for (const elem of Object.values(docElements)) {
        if (elem.type === 'scene') continue
        if (elem.type === 'connector') {
          const fromEl = docElements[elem.fromId]
          const toEl = docElements[elem.toId]
          if (!fromEl || !toEl) continue
          const pts = computeConnectorPathPoints(
            fromEl,
            toEl,
            elem.fromAnchor ?? 'auto',
            elem.toAnchor ?? 'auto',
          )
          if (boxesIntersect(box, connectorBoundingBoxFromPoints(pts))) {
            hitIds.push(elem.id)
          }
        } else if (boxesIntersect(box, computeBoundingBox(elem.position, elem.size))) {
          hitIds.push(elem.id)
        }
      }

      const nextSelection = marquee.additive
        ? Array.from(new Set([...snapshot.selectedIds, ...hitIds]))
        : hitIds
      applySelection(nextSelection)
      suppressNextBlankClickRef.current = true
    }
    setMarquee(null)
  }

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    flushPendingPointerUpdate()
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略未捕获指针释放异常
    }
    if (marquee !== null) {
      finishMarquee(toCanvasPoint(event, event.currentTarget))
      return
    }

    if (connect !== null) {
      const point = toCanvasPoint(event, event.currentTarget)
      const target = nodeAtPoint(point, connect.fromId)
      if (target !== undefined) {
        const source = snapshot.document.elements[connect.fromId]
        const sourceCenter =
          source === undefined
            ? undefined
            : {
                x: source.position.x + source.size.width / 2,
                y: source.position.y + source.size.height / 2,
              }
        onConnect?.({
          fromId: connect.fromId,
          toId: target.id,
          fromAnchor: connect.fromAnchor,
          toAnchor:
            sourceCenter === undefined
              ? oppositeSide(connect.fromAnchor)
              : resolveConnectorSide(target, 'auto', sourceCenter),
        })
      }
      suppressNextBlankClickRef.current = true
      setConnect(null)
      return
    }
    finishDrag()
  }

  const handlePointerCancel = () => {
    flushPendingPointerUpdate()
    if (marquee !== null) {
      setMarquee(null)
      return
    }
    if (connect !== null) {
      setConnect(null)
      return
    }
    finishDrag()
  }

  const finishDrag = () => {
    setAlignmentGuides([])
    if (drag === null) return
    // 真实浏览器中 setPointerCapture 会把抬手后的合成 click 重定向到 <svg>，抑制空白分支误清空刚选中的节点
    suppressNextBlankClickRef.current = true

    if (drag.mode === 'move' && drag.groupPeers !== undefined) {
      const moves: ElementMoveItem[] = []
      for (const [peerId, entry] of Object.entries(drag.groupPeers)) {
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
      drag.preview.position.x !== drag.original.position.x ||
      drag.preview.position.y !== drag.original.position.y ||
      drag.preview.size.width !== drag.original.size.width ||
      drag.preview.size.height !== drag.original.size.height
    // 拖拽期间元素可能已被撤销或 Agent 改过:此时不能拿拖拽开始时的几何覆盖新状态
    const current = snapshot.document.elements[drag.id]
    const stale =
      current === undefined ||
      current.position.x !== drag.original.position.x ||
      current.position.y !== drag.original.position.y ||
      current.size.width !== drag.original.size.width ||
      current.size.height !== drag.original.size.height

    if (changed && !stale) {
      if (drag.mode === 'move') {
        onElementMove?.(drag.id, drag.preview.position)
      } else {
        onElementResize?.(drag.id, drag.preview)
      }
    }
    setDrag(null)
  }

  useEffect(() => {
    if (connect === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConnect(null)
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
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerup', onWindowPointerUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerup', onWindowPointerUp)
    }
  }, [connect])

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

      // Enter 直接对单个选中元素开启就地文字编辑（与主流白板产品一致）
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (onElementDoubleClick !== undefined && snapshot.selectedIds.length === 1) {
          const targetId = snapshot.selectedIds[0]
          if (targetId !== undefined) {
            event.preventDefault()
            onElementDoubleClick(targetId)
            return
          }
        }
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
    commitMoves,
    height,
    onDeleteSelected,
    onElementDoubleClick,
    onElementMove,
    onElementSelect,
    onElementsMove,
    onSelectionChange,
    snapshot.document.elements,
    snapshot.selectedIds,
    width,
  ])

  const displayMap: Record<string, CanvasElement> = { ...snapshot.document.elements }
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
  const elements = Object.values(displayMap)
  const connectors = elements.filter((element) => element.type === 'connector')
  const nodeLayer = (element: CanvasElement): number => {
    if (element.type === 'image') return 0
    if (element.type === 'shape') return 1
    return 2
  }
  // 显式分层:背景图片永远在形状/文本之下,避免文档插入顺序导致标题被盖住
  const nodes = elements
    .filter((element) => element.type !== 'connector' && element.type !== 'scene')
    .sort((left, right) => nodeLayer(left) - nodeLayer(right))
  const elementMap = displayMap
  const highlightedSet = new Set(snapshot.highlightedIds)
  const focusedId = snapshot.focusedId
  const selectedSet = new Set(snapshot.selectedIds)

  const handleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (interactionDisabled) return
    if (isCreateMode) {
      const target = event.target as Element
      const isBackground =
        target === event.currentTarget || target.getAttribute('data-role') === 'canvas-background'
      if (isBackground) {
        const rect = svgRef.current?.getBoundingClientRect()
        const scaleX = rect && rect.width > 0 ? width / rect.width : 1
        const scaleY = rect && rect.height > 0 ? height / rect.height : 1
        onCreateAtPoint?.({
          x: Math.round((event.clientX - (rect?.left ?? 0)) * scaleX),
          y: Math.round((event.clientY - (rect?.top ?? 0)) * scaleY),
        })
        return
      }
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

  const handleDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (interactionDisabled) return
    const rect = svgRef.current?.getBoundingClientRect()
    // jsdom 等无布局环境下 getBoundingClientRect 为零尺寸, 按 1:1 换算
    const scaleX = rect && rect.width > 0 ? width / rect.width : 1
    const scaleY = rect && rect.height > 0 ? height / rect.height : 1
    const point: Point = {
      x: (event.clientX - (rect?.left ?? 0)) * scaleX,
      y: (event.clientY - (rect?.top ?? 0)) * scaleY,
    }
    const target = event.target as Element
    const group = target.closest('[data-element-id]')
    // 真实浏览器中指针捕获可能将第二次点击后的合成 dblclick 重定向到 <svg> (event.currentTarget)，此时回退用几何坐标命中节点
    const hitId =
      group?.getAttribute('data-element-id') ??
      (target === event.currentTarget ? (nodeAtPoint(point, '')?.id ?? null) : null)
    if (hitId !== null) {
      onElementDoubleClick?.(hitId)
      return
    }
    if (!onCanvasDoubleClick) return
    onCanvasDoubleClick(point)
  }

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

  return (
    <div
      data-component="canvas-view"
      style={{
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
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{ display: 'block', userSelect: 'none' }}
      >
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
          x={0}
          y={0}
          width={width}
          height={height}
          fill={canvasTheme.background}
        />
        {canvasTheme.pattern !== 'none' && (
          <rect
            x={0}
            y={0}
            width={width}
            height={height}
            fill="url(#canvas-dot-grid)"
            pointerEvents="none"
          />
        )}
        <g data-layer="connectors">
          {connectors.map((element) => {
            const elemAttr = showAttribution ? attributions?.[element.id] : undefined
            const dimmed =
              showAttribution && attributionFilter !== null && elemAttr?.kind !== attributionFilter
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
                canvasTheme={canvasTheme}
                onPointerDown={(event) => beginDrag(event, element)}
              />
            )
          })}
        </g>
        <g data-layer="nodes">
          {nodes.map((element) => {
            const elemAttr = showAttribution ? attributions?.[element.id] : undefined
            const dimmed =
              showAttribution && attributionFilter !== null && elemAttr?.kind !== attributionFilter
            return (
              <g
                key={element.id}
                onPointerEnter={() => setHoveredNodeId(element.id)}
                onPointerLeave={() =>
                  setHoveredNodeId((prev) => (prev === element.id ? null : prev))
                }
              >
                <ElementView
                  element={element}
                  elements={elementMap}
                  highlighted={highlightedSet.has(element.id)}
                  focused={focusedId === element.id}
                  selected={selectedSet.has(element.id)}
                  attribution={elemAttr}
                  dimmed={dimmed}
                  canvasTheme={canvasTheme}
                  onPointerDown={(event) => beginDrag(event, element)}
                />
              </g>
            )
          })}
        </g>
        {connect !== null &&
          (() => {
            const source = elementMap[connect.fromId]
            if (source === undefined) return null
            const target = connect.targetId === undefined ? undefined : elementMap[connect.targetId]
            const end =
              target === undefined
                ? connect.current
                : sidePoint(target, oppositeSide(connect.fromAnchor))
            return (
              <g data-role="connection-preview" pointerEvents="none">
                <line
                  x1={connect.start.x}
                  y1={connect.start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke={canvasTheme.focusStroke}
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                />
                {target !== undefined && (
                  <rect
                    x={target.position.x - 4}
                    y={target.position.y - 4}
                    width={target.size.width + 8}
                    height={target.size.height + 8}
                    rx={8}
                    fill="none"
                    stroke={canvasTheme.focusStroke}
                    strokeWidth={1.5}
                  />
                )}
                <circle
                  cx={connect.start.x}
                  cy={connect.start.y}
                  r={3.5}
                  fill={canvasTheme.focusStroke}
                />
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
                stroke="#d16a5e"
                strokeWidth={1}
                strokeOpacity={0.85}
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
                stroke="#d16a5e"
                strokeWidth={1}
                strokeOpacity={0.85}
              />
            ),
          )}
        </g>
        <g data-layer="selection">
          {hoveredNodeId !== null &&
            drag === null &&
            marquee === null &&
            !selectedSet.has(hoveredNodeId) &&
            (() => {
              const hovered = elementMap[hoveredNodeId]
              if (!hovered || hovered.type === 'connector' || hovered.type === 'scene') return null
              const { x: hx, y: hy } = hovered.position
              const { width: hw, height: hh } = hovered.size
              const hcx = hx + hw / 2
              const hcy = hy + hh / 2
              const hoverProps = {
                'data-role': 'hover-outline',
                fill: 'none',
                stroke: canvasTheme.focusStroke,
                strokeWidth: 1.25,
                strokeOpacity: 0.48,
                pointerEvents: 'none' as const,
              }
              if (hovered.type === 'shape') {
                switch (hovered.shapeKind) {
                  case 'circle':
                    return (
                      <ellipse
                        {...hoverProps}
                        cx={hcx}
                        cy={hcy}
                        rx={hw / 2 + 1.5}
                        ry={hh / 2 + 1.5}
                      />
                    )
                  case 'diamond':
                    return (
                      <polygon
                        {...hoverProps}
                        points={`${hcx},${hy - 1.5} ${hx + hw + 1.5},${hcy} ${hcx},${hy + hh + 1.5} ${hx - 1.5},${hcy}`}
                      />
                    )
                  case 'triangle':
                    return (
                      <polygon
                        {...hoverProps}
                        points={`${hcx},${hy - 1.5} ${hx + hw + 1.5},${hy + hh + 1.5} ${hx - 1.5},${hy + hh + 1.5}`}
                      />
                    )
                  case 'hexagon':
                    return (
                      <polygon
                        {...hoverProps}
                        points={[
                          [hx + hw * 0.25, hy - 1.5],
                          [hx + hw * 0.75, hy - 1.5],
                          [hx + hw + 1.5, hcy],
                          [hx + hw * 0.75, hy + hh + 1.5],
                          [hx + hw * 0.25, hy + hh + 1.5],
                          [hx - 1.5, hcy],
                        ]
                          .map(([px, py]) => `${px},${py}`)
                          .join(' ')}
                      />
                    )
                  case 'star': {
                    const outer = Math.min(hw, hh) / 2 + 1.5
                    const inner = outer * 0.45
                    const starPts: string[] = []
                    for (let idx = 0; idx < 10; idx += 1) {
                      const angle = -Math.PI / 2 + (idx * Math.PI) / 5
                      const radius = idx % 2 === 0 ? outer : inner
                      starPts.push(
                        `${hcx + Math.cos(angle) * radius},${hcy + Math.sin(angle) * radius}`,
                      )
                    }
                    return <polygon {...hoverProps} points={starPts.join(' ')} />
                  }
                  default:
                    break
                }
              }
              return (
                <rect
                  {...hoverProps}
                  x={hx - 1.5}
                  y={hy - 1.5}
                  width={hw + 3}
                  height={hh + 3}
                  rx={hovered.type === 'shape' ? (hovered.style.borderRadius ?? 9) : 8}
                />
              )
            })()}
          {[...selectedSet].map((id) => {
            const element = elementMap[id]
            if (element === undefined || element.type === 'scene') return null

            if (element.type === 'connector') {
              const fromEl = elementMap[element.fromId]
              const toEl = elementMap[element.toId]
              if (!fromEl || !toEl) return null
              const pts = computeConnectorPathPoints(
                fromEl,
                toEl,
                element.fromAnchor ?? 'auto',
                element.toAnchor ?? 'auto',
              )
              const d = roundedPolylinePath(pts)
              const startPt = pts[0]
              const endPt = pts.at(-1)
              return (
                <g key={id} data-role="connector-selection-overlay" pointerEvents="none">
                  <path
                    d={d}
                    fill="none"
                    stroke={canvasTheme.focusStroke}
                    strokeWidth={6}
                    strokeOpacity={0.16}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={canvasTheme.focusStroke}
                    strokeWidth={1.75}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {startPt !== undefined && (
                    <circle
                      cx={startPt.x}
                      cy={startPt.y}
                      r={4}
                      fill="#ffffff"
                      stroke={canvasTheme.focusStroke}
                      strokeWidth={1.75}
                    />
                  )}
                  {endPt !== undefined && (
                    <circle
                      cx={endPt.x}
                      cy={endPt.y}
                      r={4}
                      fill="#ffffff"
                      stroke={canvasTheme.focusStroke}
                      strokeWidth={1.75}
                    />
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
                  x={x - 1}
                  y={y - 1}
                  width={w + 2}
                  height={h + 2}
                  rx={4}
                  fill="none"
                  stroke={canvasTheme.focusStroke}
                  strokeWidth={1.25}
                  pointerEvents="none"
                />
                {singleSelected &&
                  onElementResize !== undefined &&
                  (
                    [
                      ['nw', x - 1, y - 1],
                      ['ne', x + w + 1, y - 1],
                      ['sw', x - 1, y + h + 1],
                      ['se', x + w + 1, y + h + 1],
                    ] as const
                  ).map(([corner, cx, cy]) => (
                    <rect
                      key={corner}
                      data-role="resize-handle"
                      data-corner={corner}
                      x={cx - 4}
                      y={cy - 4}
                      width={8}
                      height={8}
                      rx={2}
                      fill="#ffffff"
                      stroke={canvasTheme.focusStroke}
                      strokeWidth={1.5}
                      style={{
                        cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                      }}
                      onPointerDown={(event) => beginResize(event, element, corner)}
                      onClick={(event) => event.stopPropagation()}
                    />
                  ))}
                {singleSelected &&
                  onConnect !== undefined &&
                  (['top', 'right', 'bottom', 'left'] as const).map((side) => {
                    const point = sidePoint(element, side)
                    const px =
                      side === 'left'
                        ? point.x - CONNECTION_PORT_OFFSET
                        : side === 'right'
                          ? point.x + CONNECTION_PORT_OFFSET
                          : point.x
                    const py =
                      side === 'top'
                        ? point.y - CONNECTION_PORT_OFFSET
                        : side === 'bottom'
                          ? point.y + CONNECTION_PORT_OFFSET
                          : point.y
                    return (
                      <circle
                        key={side}
                        data-role="connection-port"
                        data-anchor={side}
                        cx={px}
                        cy={py}
                        r={4}
                        fill={canvasTheme.focusStroke}
                        fillOpacity={0.2}
                        stroke={canvasTheme.focusStroke}
                        strokeWidth={1.25}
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
              fill={canvasTheme.focusStroke}
              fillOpacity={0.08}
              stroke={canvasTheme.focusStroke}
              strokeWidth={1.25}
              pointerEvents="none"
            />
          )}
        </g>
        {plannedPreview !== null && (
          <g data-layer="dry-run-preview" pointerEvents="none">
            {plannedPreview.creates.map((item) => {
              const pos = (item.data?.position as Point | undefined) ?? { x: 80, y: 80 }
              const sz = (item.data?.size as Size | undefined) ?? { width: 140, height: 68 }
              const label = typeof item.data?.text === 'string' ? item.data.text : item.type
              return (
                <g key={`dry-create-${item.id}`}>
                  <rect
                    x={pos.x}
                    y={pos.y}
                    width={sz.width}
                    height={sz.height}
                    rx={8}
                    fill="rgba(16, 185, 129, 0.14)"
                    stroke="#10b981"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                  />
                  <text x={pos.x + 8} y={pos.y + 18} fontSize={11} fontWeight={600} fill="#047857">
                    + {label}
                  </text>
                </g>
              )
            })}
            {plannedPreview.updates.map((item) => {
              const existing = elementMap[item.id]
              const pos = (item.data?.position as Point | undefined) ?? existing?.position
              const sz = (item.data?.size as Size | undefined) ?? existing?.size
              if (!pos || !sz) return null
              return (
                <rect
                  key={`dry-update-${item.id}`}
                  x={pos.x - 3}
                  y={pos.y - 3}
                  width={sz.width + 6}
                  height={sz.height + 6}
                  rx={8}
                  fill="rgba(245, 158, 11, 0.12)"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeDasharray="5 3"
                />
              )
            })}
            {plannedPreview.deletes.map((item) => {
              const existing = elementMap[item.id]
              if (!existing || existing.type === 'connector') return null
              return (
                <rect
                  key={`dry-delete-${item.id}`}
                  x={existing.position.x - 3}
                  y={existing.position.y - 3}
                  width={existing.size.width + 6}
                  height={existing.size.height + 6}
                  rx={8}
                  fill="rgba(239, 68, 68, 0.14)"
                  stroke="#ef4444"
                  strokeWidth={2}
                  strokeDasharray="4 3"
                />
              )
            })}
          </g>
        )}
      </svg>
      {children}
    </div>
  )
}
