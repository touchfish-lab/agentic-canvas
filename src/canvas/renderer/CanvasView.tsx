/**
 * 画布 SVG 视图(任务 6.1, M1-F)
 *
 * 规范依据: openspec/changes/m1-vertical-slice/specs/canvas-rendering/spec.md
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 说明:
 * 1. Zustand(vanilla store)订阅驱动, store 变化自动重渲染, 无需手动刷新
 * 2. M1 固定坐标系, 不做视口变换(平移/缩放属 M2)
 * 3. 双击空白区域回调 onCanvasDoubleClick 供交互层创建元素;
 *    元素内部的双击不冒泡为画布创建(就地编辑属 M2)
 */

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import type { AnchorPosition, CanvasElement, Point, Size } from '../../shared/element'
import { computeAnchorPoint, computeBoundingBox, resolveConnectorSide } from '../../shared/geometry'
import type { CanvasStore } from '../../shared/store'
import { CANVAS_BACKGROUND } from './theme'
import { useCanvasSnapshot } from './useCanvasSnapshot'
import { ElementView } from './ElementView'

const CANVAS_DEFAULT_WIDTH = 1600
const CANVAS_DEFAULT_HEIGHT = 1000

export interface CanvasConnection {
  readonly fromId: string
  readonly toId: string
  readonly fromAnchor: Exclude<AnchorPosition, 'auto' | 'center'>
  readonly toAnchor: Exclude<AnchorPosition, 'auto' | 'center'>
}

export type ConnectSide = CanvasConnection['fromAnchor']

export interface CanvasViewProps {
  /** 画布 store 实例 */
  readonly store: CanvasStore
  /** 逻辑坐标宽度 */
  readonly width?: number
  /** 逻辑坐标高度 */
  readonly height?: number
  /** 双击画布空白处的回调, 参数为双击位置的画布逻辑坐标 */
  readonly onCanvasDoubleClick?: (point: Point) => void
  /** 点击元素/空白处的选择回调;null 表示清空选择 */
  readonly onElementSelect?: (id: string | null) => void
  /** 拖动元素后提交新的位置 */
  readonly onElementMove?: (id: string, position: Point) => void
  /** 拖拽手柄后提交新的几何 */
  readonly onElementResize?: (id: string, geometry: { position: Point; size: Size }) => void
  /** 双击已有元素,用于就地编辑文字 */
  readonly onElementDoubleClick?: (id: string) => void
  /** Delete/Backspace 删除当前选择 */
  readonly onDeleteSelected?: (ids: readonly string[]) => void
  /** 从已有元素拖出连接后创建 connector */
  readonly onConnect?: (connection: CanvasConnection) => void
  /** 叠加层(行内文本编辑器等), 渲染在画布容器内、SVG 之上 */
  readonly children?: ReactNode
}

export function CanvasView({
  store,
  width = CANVAS_DEFAULT_WIDTH,
  height = CANVAS_DEFAULT_HEIGHT,
  onCanvasDoubleClick,
  onElementSelect,
  onElementMove,
  onElementResize,
  onElementDoubleClick,
  onDeleteSelected,
  onConnect,
  children,
}: CanvasViewProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const snapshot = useCanvasSnapshot(store)
  type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'
  const [drag, setDrag] = useState<{
    readonly id: string
    readonly mode: 'move' | 'resize'
    readonly corner?: ResizeCorner
    readonly start: Point
    readonly original: CanvasElement
    readonly preview: { readonly position: Point; readonly size: Size }
  } | null>(null)
  const [connect, setConnect] = useState<{
    readonly fromId: string
    readonly fromAnchor: ConnectSide
    readonly start: Point
    readonly current: Point
    readonly targetId?: string
  } | null>(null)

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
    if (onConnect === undefined) return
    event.stopPropagation()
    event.preventDefault()
    onElementSelect?.(element.id)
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
    if (
      element.type === 'connector' ||
      element.type === 'scene' ||
      (!onElementMove && !onElementResize)
    ) {
      return
    }
    event.stopPropagation()
    event.preventDefault()
    onElementSelect?.(element.id)
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    setDrag({
      id: element.id,
      mode: 'move',
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
    })
  }

  const beginResize = (
    event: ReactPointerEvent<SVGCircleElement>,
    element: CanvasElement,
    corner: ResizeCorner,
  ) => {
    if (!onElementResize) return
    event.stopPropagation()
    event.preventDefault()
    onElementSelect?.(element.id)
    const svg = event.currentTarget.ownerSVGElement
    svg?.setPointerCapture?.(event.pointerId)
    setDrag({
      id: element.id,
      mode: 'resize',
      corner,
      start: toCanvasPoint(event, svg),
      original: element,
      preview: { position: element.position, size: element.size },
    })
  }

  // 元素必须留在画布内:拖出去之后既看不见也选不中,只能靠撤销救回来
  const clampPosition = (position: Point, size: Size): Point => ({
    x: Math.min(Math.max(0, position.x), Math.max(0, width - size.width)),
    y: Math.min(Math.max(0, position.y), Math.max(0, height - size.height)),
  })

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (connect !== null) {
      const point = toCanvasPoint(event, event.currentTarget)
      const target = nodeAtPoint(point, connect.fromId)
      setConnect({
        ...connect,
        current: point,
        targetId: target?.id,
      })
      return
    }
    if (drag === null) return
    const point = toCanvasPoint(event, event.currentTarget)
    const dx = point.x - drag.start.x
    const dy = point.y - drag.start.y
    if (drag.mode === 'move') {
      setDrag({
        ...drag,
        preview: {
          position: clampPosition(
            { x: drag.original.position.x + dx, y: drag.original.position.y + dy },
            drag.original.size,
          ),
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
      nextWidth = Math.max(minSize, original.size.width - dx)
      x = original.position.x + (original.size.width - nextWidth)
    } else {
      nextWidth = Math.max(minSize, original.size.width + dx)
    }
    if (drag.corner === 'nw' || drag.corner === 'ne') {
      nextHeight = Math.max(minSize, original.size.height - dy)
      y = original.position.y + (original.size.height - nextHeight)
    } else {
      nextHeight = Math.max(minSize, original.size.height + dy)
    }
    // 缩放同样夹在画布内:左上角不能出界,右下角不能越过画布边
    x = Math.min(Math.max(0, x), Math.max(0, width - minSize))
    y = Math.min(Math.max(0, y), Math.max(0, height - minSize))
    nextWidth = Math.min(nextWidth, width - x)
    nextHeight = Math.min(nextHeight, height - y)

    setDrag({
      ...drag,
      preview: { position: { x, y }, size: { width: nextWidth, height: nextHeight } },
    })
  }

  const handlePointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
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
      setConnect(null)
      return
    }
    finishDrag()
  }

  const handlePointerCancel = () => {
    if (connect !== null) {
      setConnect(null)
      return
    }
    finishDrag()
  }

  const finishDrag = () => {
    if (drag === null) return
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
    if (onDeleteSelected === undefined) return
    // 即使焦点不在画布容器,也支持 Delete 删除当前选择;输入框焦点时不拦截
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]'))
        return
      if (snapshot.selectedIds.length === 0) return
      event.preventDefault()
      onDeleteSelected(snapshot.selectedIds)
    }
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [onDeleteSelected, snapshot.selectedIds])

  const displayMap: Record<string, CanvasElement> = { ...snapshot.document.elements }
  if (drag !== null) {
    const current = displayMap[drag.id]
    if (current !== undefined) {
      displayMap[drag.id] = { ...current, ...drag.preview } as CanvasElement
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
    if (!onElementSelect) return
    const target = event.target as Element
    const group = target.closest('[data-element-id]')
    onElementSelect(group?.getAttribute('data-element-id') ?? null)
  }

  const handleDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    const target = event.target as Element
    const group = target.closest('[data-element-id]')
    if (group !== null) {
      const id = group.getAttribute('data-element-id')
      if (id !== null) onElementDoubleClick?.(id)
      return
    }
    if (!onCanvasDoubleClick) return
    const rect = svgRef.current?.getBoundingClientRect()
    // jsdom 等无布局环境下 getBoundingClientRect 为零尺寸, 按 1:1 换算
    const scaleX = rect && rect.width > 0 ? width / rect.width : 1
    const scaleY = rect && rect.height > 0 ? height / rect.height : 1
    onCanvasDoubleClick({
      x: (event.clientX - (rect?.left ?? 0)) * scaleX,
      y: (event.clientY - (rect?.top ?? 0)) * scaleY,
    })
  }

  return (
    <div
      data-component="canvas-view"
      style={{
        position: 'relative',
        width,
        height,
        overflow: 'auto',
        background: CANVAS_BACKGROUND,
        border: '1px solid #e2e8f0',
        borderRadius: 8,
      }}
    >
      <svg
        ref={svgRef}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        style={{ display: 'block' }}
      >
        <defs>
          {/* 工作台视觉:极浅的点阵网格,让空白画布保持可读的空间感 */}
          <pattern id="canvas-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#d7dde5" opacity="0.6" />
          </pattern>
          <marker
            id="connector-arrow-end"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
          <marker
            id="connector-arrow-start"
            viewBox="0 0 10 10"
            refX="1"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker>
        </defs>
        <rect
          data-role="canvas-background"
          x={0}
          y={0}
          width={width}
          height={height}
          fill={CANVAS_BACKGROUND}
        />
        <rect
          x={0}
          y={0}
          width={width}
          height={height}
          fill="url(#canvas-dot-grid)"
          pointerEvents="none"
        />
        <g data-layer="connectors">
          {connectors.map((element) => (
            <ElementView
              key={element.id}
              element={element}
              elements={elementMap}
              highlighted={highlightedSet.has(element.id)}
              focused={focusedId === element.id}
              onPointerDown={(event) => beginDrag(event, element)}
            />
          ))}
        </g>
        <g data-layer="nodes">
          {nodes.map((element) => (
            <ElementView
              key={element.id}
              element={element}
              elements={elementMap}
              highlighted={highlightedSet.has(element.id)}
              focused={focusedId === element.id}
              onPointerDown={(event) => beginDrag(event, element)}
            />
          ))}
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
                  stroke="#2563eb"
                  strokeWidth={1.5}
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
                    stroke="#2563eb"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                )}
                <circle cx={connect.start.x} cy={connect.start.y} r={3} fill="#2563eb" />
              </g>
            )
          })()}
        <g data-layer="selection">
          {[...selectedSet].map((id) => {
            const element = elementMap[id]
            if (element === undefined || element.type === 'connector' || element.type === 'scene')
              return null
            const { x, y } = element.position
            const { width: w, height: h } = element.size
            return (
              <g key={id} data-role="selection-overlay">
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
                {onElementResize !== undefined &&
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
                      r={5}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth={1.5}
                      style={{ cursor: 'nwse-resize' }}
                      onPointerDown={(event) => beginResize(event, element, corner)}
                      onClick={(event) => event.stopPropagation()}
                    />
                  ))}
                {onConnect !== undefined &&
                  (['top', 'right', 'bottom', 'left'] as const).map((side) => {
                    const point = sidePoint(element, side)
                    return (
                      <circle
                        key={side}
                        data-role="connection-port"
                        data-anchor={side}
                        cx={point.x}
                        cy={point.y}
                        r={5}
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
        </g>
      </svg>
      {children}
    </div>
  )
}
