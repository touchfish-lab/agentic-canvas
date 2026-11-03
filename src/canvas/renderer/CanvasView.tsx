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

import { useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import type { Point } from '../../shared/element'
import type { CanvasStore } from '../../shared/store'
import { CANVAS_BACKGROUND } from './theme'
import { useCanvasSnapshot } from './useCanvasSnapshot'
import { ElementView } from './ElementView'

const CANVAS_DEFAULT_WIDTH = 1600
const CANVAS_DEFAULT_HEIGHT = 1000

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
  /** 叠加层(行内文本编辑器等), 渲染在画布容器内、SVG 之上 */
  readonly children?: ReactNode
}

export function CanvasView({
  store,
  width = CANVAS_DEFAULT_WIDTH,
  height = CANVAS_DEFAULT_HEIGHT,
  onCanvasDoubleClick,
  onElementSelect,
  children,
}: CanvasViewProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const snapshot = useCanvasSnapshot(store)

  const elements = Object.values(snapshot.document.elements)
  const connectors = elements.filter((element) => element.type === 'connector')
  const nodes = elements.filter((element) => element.type !== 'connector')
  const elementMap = snapshot.document.elements
  const highlightedSet = new Set(snapshot.highlightedIds)
  const focusedId = snapshot.focusedId

  const handleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!onElementSelect) return
    const target = event.target as Element
    const group = target.closest('[data-element-id]')
    onElementSelect(group?.getAttribute('data-element-id') ?? null)
  }

  const handleDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!onCanvasDoubleClick) {
      return
    }
    const target = event.target as Element
    if (target.closest('[data-element-id]')) {
      return
    }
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
            />
          ))}
        </g>
      </svg>
      {children}
    </div>
  )
}
