/**
 * 右下角可折叠画布缩略小地图:直观展示全部元素空间分布并支持点击平移定位。
 */

import { useState } from 'react'
import type { CanvasElement, Point } from '../../shared/element'
import { MapIcon } from './icons'

export interface MinimapProps {
  readonly elements: readonly CanvasElement[]
  readonly canvasWidth: number
  readonly canvasHeight: number
  readonly panOffset: Point
  readonly scale: number
  readonly onPanToCanvasPoint: (point: Point) => void
}

const MINI_W = 152
const MINI_H = 102

export function Minimap({
  elements,
  canvasWidth,
  canvasHeight,
  panOffset,
  scale,
  onPanToCanvasPoint,
}: MinimapProps) {
  const [collapsed, setCollapsed] = useState(false)
  const nodes = elements.filter((el) => el.type !== 'connector' && el.type !== 'scene')

  if (collapsed) {
    return (
      <button
        type="button"
        className="minimap-collapsed-btn"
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
  const viewW = Math.min(MINI_W, MINI_W / Math.max(0.25, scale))
  const viewH = Math.min(MINI_H, MINI_H / Math.max(0.25, scale))
  const viewX = Math.min(
    Math.max(0, MINI_W / 2 - viewW / 2 - (panOffset.x * ratioX) / Math.max(0.25, scale)),
    MINI_W - viewW,
  )
  const viewY = Math.min(
    Math.max(0, MINI_H / 2 - viewH / 2 - (panOffset.y * ratioY) / Math.max(0.25, scale)),
    MINI_H - viewH,
  )

  return (
    <div className="canvas-minimap" data-testid="canvas-minimap">
      <div className="minimap-head">
        <span>缩略地图</span>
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
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const relX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5
          const relY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
          onPanToCanvasPoint({
            x: relX * canvasWidth,
            y: relY * canvasHeight,
          })
        }}
      >
        {nodes.map((el) => (
          <rect
            key={el.id}
            x={el.position.x * ratioX}
            y={el.position.y * ratioY}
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
          fill="rgba(59, 130, 246, 0.1)"
          stroke="#3b82f6"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  )
}
