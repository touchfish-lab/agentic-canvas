/**
 * 等距磁吸双端间距标尺与像素胶囊渲染层（issue #238）：
 *
 * 挂载于 `<g data-layer="guides" pointerEvents="none">` 内，
 * 导出 SVG / PNG 时随 `[data-layer="guides"]` 一并自动净化剥离。
 */

import type { SpacingGuideSegment } from '../interactions/equalSpacingSnap'

export interface SpacingGuidesLayerProps {
  readonly guides: readonly SpacingGuideSegment[]
}

const RULER_COLOR = '#e11d48'
const BADGE_FILL = '#be123c'

export function SpacingGuidesLayer({ guides }: SpacingGuidesLayerProps) {
  if (guides.length === 0) return null

  return (
    <>
      {guides.map((guide, index) => {
        if (guide.axis === 'x') {
          const midX = (guide.start + guide.end) / 2
          const y = guide.cross
          const label = `${guide.gap} px`
          const pillW = Math.max(44, label.length * 7.2 + 12)
          return (
            <g
              key={`spacing-x-${index}`}
              data-role="spacing-guide"
              data-axis="x"
              data-gap={guide.gap}
            >
              {/* 双端工字端线 */}
              <line
                x1={guide.start}
                y1={y - 7}
                x2={guide.start}
                y2={y + 7}
                stroke={RULER_COLOR}
                strokeWidth={1.6}
              />
              <line
                x1={guide.end}
                y1={y - 7}
                x2={guide.end}
                y2={y + 7}
                stroke={RULER_COLOR}
                strokeWidth={1.6}
              />
              {/* 间距主标尺线 */}
              <line
                x1={guide.start}
                y1={y}
                x2={guide.end}
                y2={y}
                stroke={RULER_COLOR}
                strokeWidth={1.5}
              />
              {/* 双端小箭头 */}
              <polyline
                points={`${guide.start + 5},${y - 3.5} ${guide.start + 1},${y} ${guide.start + 5},${y + 3.5}`}
                fill="none"
                stroke={RULER_COLOR}
                strokeWidth={1.4}
              />
              <polyline
                points={`${guide.end - 5},${y - 3.5} ${guide.end - 1},${y} ${guide.end - 5},${y + 3.5}`}
                fill="none"
                stroke={RULER_COLOR}
                strokeWidth={1.4}
              />
              {/* 像素距离胶囊（>= 12px 字号，高对比白字红底） */}
              <g data-role="spacing-badge" transform={`translate(${midX}, ${y - 16})`}>
                <rect x={-pillW / 2} y={-10} width={pillW} height={20} rx={6} fill={BADGE_FILL} />
                <text x={0} y={4} textAnchor="middle" fontSize={12} fontWeight={700} fill="#ffffff">
                  {label}
                </text>
              </g>
            </g>
          )
        }

        const midY = (guide.start + guide.end) / 2
        const x = guide.cross
        const label = `${guide.gap} px`
        const pillW = Math.max(44, label.length * 7.2 + 12)
        return (
          <g
            key={`spacing-y-${index}`}
            data-role="spacing-guide"
            data-axis="y"
            data-gap={guide.gap}
          >
            <line
              x1={x - 7}
              y1={guide.start}
              x2={x + 7}
              y2={guide.start}
              stroke={RULER_COLOR}
              strokeWidth={1.6}
            />
            <line
              x1={x - 7}
              y1={guide.end}
              x2={x + 7}
              y2={guide.end}
              stroke={RULER_COLOR}
              strokeWidth={1.6}
            />
            <line
              x1={x}
              y1={guide.start}
              x2={x}
              y2={guide.end}
              stroke={RULER_COLOR}
              strokeWidth={1.5}
            />
            <polyline
              points={`${x - 3.5},${guide.start + 5} ${x},${guide.start + 1} ${x + 3.5},${guide.start + 5}`}
              fill="none"
              stroke={RULER_COLOR}
              strokeWidth={1.4}
            />
            <polyline
              points={`${x - 3.5},${guide.end - 5} ${x},${guide.end - 1} ${x + 3.5},${guide.end - 5}`}
              fill="none"
              stroke={RULER_COLOR}
              strokeWidth={1.4}
            />
            <g data-role="spacing-badge" transform={`translate(${x + pillW / 2 + 10}, ${midY})`}>
              <rect x={-pillW / 2} y={-10} width={pillW} height={20} rx={6} fill={BADGE_FILL} />
              <text x={0} y={4} textAnchor="middle" fontSize={12} fontWeight={700} fill="#ffffff">
                {label}
              </text>
            </g>
          </g>
        )
      })}
    </>
  )
}
