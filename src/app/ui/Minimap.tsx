/**
 * 右下角可折叠画布缩略小地图:直观展示全部元素空间分布并支持点击平移定位。
 */

import type { BoundingBox } from '../../shared/geometry'
import type { SpawnViewport } from '../elementSpawn'
import { useState, useLayoutEffect, useRef, type PointerEvent } from 'react'
import type { CanvasElement, Point } from '../../shared/element'
import { MapIcon } from './icons'

export interface MinimapProps {
  readonly elements: readonly CanvasElement[]
  readonly region: BoundingBox
  readonly viewport: SpawnViewport | null
  readonly drawerWidth: number
  readonly onPanToCanvasPoint: (point: Point, dragging: boolean) => void
}

const MINI_W = 152
const MINI_H = 102

export function Minimap({
  elements,
  region: { x, y, width: canvasWidth, height: canvasHeight },
  viewport,
  drawerWidth,
  onPanToCanvasPoint,
}: MinimapProps) {
  const [collapsed, setCollapsed] = useState(false)
  const nodes = elements.filter((el) => el.type !== 'connector' && el.type !== 'scene')

  const drag = useRef<number | null>(null)
  const frame = useRef<number | null>(null)
  const pending = useRef<Point | null>(null)
  useLayoutEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    [],
  )
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [bottom, setBottom] = useState(72)
  // 指令栏与小地图横向相交时才上移，跟随多行输入和抽屉宽度变化。
  useLayoutEffect(() => {
    const node = root.current ?? toggle.current
    const body = node?.closest('.workspace-body')
    const bar = body?.querySelector('.workbench-slot-command-bar')
    if (!node || !body || !bar || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const box = bar.getBoundingClientRect()
      const stage = body.getBoundingClientRect()
      const overlap = box.right + 8 > node.getBoundingClientRect().left
      setBottom(
        overlap
          ? Math.max(
              72,
              Math.min(stage.height - node.offsetHeight - 64, stage.bottom - box.top + 10),
            )
          : 72,
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bar)
    observer.observe(body)
    return () => observer.disconnect()
  }, [collapsed, drawerWidth])

  if (collapsed) {
    return (
      <button
        type="button"
        ref={toggle}
        className="minimap-collapsed-btn"
        style={{ bottom }}
        data-testid="minimap-toggle-btn"
        title="展开画布小地图"
        onClick={() => setCollapsed(false)}
      >
        <MapIcon size={14} />
        <span>缩略图</span>
      </button>
    )
  }

  const ratioX = MINI_W / canvasWidth
  const ratioY = MINI_H / canvasHeight
  const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max))
  // 将舞台内容区反投影到画板，再取与画板相交的部分。
  const left = viewport ? (viewport.visible.x - viewport.origin.x) / viewport.scale - x : 0
  const top = viewport ? (viewport.visible.y - viewport.origin.y) / viewport.scale - y : 0
  const right = viewport
    ? left + Math.max(0, viewport.visible.width - drawerWidth) / viewport.scale
    : canvasWidth
  const bottomEdge = viewport ? top + viewport.visible.height / viewport.scale : canvasHeight
  const viewX = clamp(left, canvasWidth) * ratioX
  const viewY = clamp(top, canvasHeight) * ratioY
  const viewW = clamp(right, canvasWidth) * ratioX - viewX
  const viewH = clamp(bottomEdge, canvasHeight) * ratioY - viewY
  function navigate(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const point = {
      x: x + clamp((event.clientX - rect.left) / rect.width, 1) * canvasWidth,
      y: y + clamp((event.clientY - rect.top) / rect.height, 1) * canvasHeight,
    }
    if (event.type === 'pointerdown') return onPanToCanvasPoint(point, false)
    pending.current = point
    if (frame.current === null) frame.current = requestAnimationFrame(flush)
  }
  function flush() {
    frame.current = null
    if (pending.current) onPanToCanvasPoint(pending.current, true)
    pending.current = null
  }
  function finish(event: PointerEvent<SVGSVGElement>) {
    if (drag.current !== event.pointerId) return
    drag.current = null
    event.currentTarget.style.cursor = ''
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    if (event.type !== 'pointerup') pending.current = null
    flush()
    if (event.currentTarget.hasPointerCapture?.(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return (
    <div ref={root} style={{ bottom }} className="canvas-minimap" data-testid="canvas-minimap">
      <div className="minimap-head">
        <span>拖动定位</span>
        <button
          type="button"
          data-testid="minimap-toggle-btn"
          title="收起小地图"
          onClick={() => setCollapsed(true)}
        >
          收起
        </button>
      </div>
      <svg
        width={MINI_W}
        height={MINI_H}
        viewBox={`0 0 ${MINI_W} ${MINI_H}`}
        className="minimap-svg"
        aria-label="缩略地图，点击或拖动定位"
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current !== null) return
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.style.cursor = 'grabbing'
          drag.current = event.pointerId
          navigate(event)
        }}
        onPointerMove={(event) => {
          if (drag.current === event.pointerId) navigate(event)
        }}
        onLostPointerCapture={finish}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        {nodes.map((el) => (
          <rect
            key={el.id}
            x={(el.position.x - x) * ratioX}
            y={(el.position.y - y) * ratioY}
            width={Math.max(4, el.size.width * ratioX)}
            height={Math.max(3, el.size.height * ratioY)}
            rx={1.5}
            fill={el.type === 'shape' ? (el.style.stroke ?? '#64748b') : '#94a3b8'}
            fillOpacity={0.65}
          />
        ))}
        <rect
          x={viewX}
          y={viewY}
          width={viewW}
          height={viewH}
          rx={2}
          fill="var(--ac-accent)"
          fillOpacity={0.12}
          stroke="var(--ac-accent)"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  )
}
