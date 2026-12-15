/**
 * Scene Frame 轻量容器视图（issue #199）。
 *
 * 纯展示叠加层：标题 + 细边框 + 「重排」按钮，绝不带 data-element-id，
 * 边框与文字不接管指针，标题栏与按钮由 CanvasView 注入手势回调。
 */

import { memo, type PointerEvent as ReactPointerEvent } from 'react'
import type { CanvasVisualTheme } from './theme'
import { SCENE_FRAME_TITLE_HEIGHT, type SceneFrameBox, type SceneFrameItem } from './sceneFrame'

/** 「重排」与「编辑」按钮的宽高，画在标题栏右侧 */
const REFLOW_BUTTON_WIDTH = 48
const REFLOW_BUTTON_HEIGHT = 18
const HEADER_BUTTON_GAP = 6

export interface SceneFrameLayerProps {
  readonly frames: readonly SceneFrameItem[]
  readonly canvasTheme: CanvasVisualTheme
  readonly onReflowScene?: (sceneId: string) => void
  readonly onEditScene?: (sceneId: string) => void
  readonly onFrameTitlePointerDown?: (
    event: ReactPointerEvent<SVGGElement>,
    sceneId: string,
  ) => void
}

/** 标题栏从 Frame 左上角向上展开，按钮贴右上角；顶到画布上边时收敛到 y=0，避免标题与按钮被裁出视口 */
function titleBar(box: SceneFrameBox) {
  return {
    x: box.x,
    y: Math.max(0, box.y - SCENE_FRAME_TITLE_HEIGHT),
    width: box.width,
    height: SCENE_FRAME_TITLE_HEIGHT,
  }
}

export const SceneFrameLayer = memo(function SceneFrameLayer({
  frames,
  canvasTheme,
  onReflowScene,
  onEditScene,
  onFrameTitlePointerDown,
}: SceneFrameLayerProps) {
  if (frames.length === 0) return null
  return (
    <g data-layer="scene-frames">
      {frames.map(({ scene, box }) => {
        const bar = titleBar(box)
        return (
          <g key={scene.id} data-testid="scene-frame" data-scene-id={scene.id}>
            <rect
              data-role="scene-frame-border"
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              rx={6}
              fill="none"
              stroke={canvasTheme.borderColor}
              strokeWidth={1}
              strokeDasharray="6 4"
              pointerEvents="none"
            />
            <g
              data-role="scene-frame-title"
              style={{ cursor: onFrameTitlePointerDown === undefined ? undefined : 'move' }}
              onPointerDown={
                onFrameTitlePointerDown === undefined
                  ? undefined
                  : (event) => onFrameTitlePointerDown(event, scene.id)
              }
            >
              <rect
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
                rx={4}
                fill={canvasTheme.background}
                stroke={canvasTheme.borderColor}
                strokeWidth={1}
              />
              <text
                x={bar.x + 8}
                y={bar.y + 16}
                fontSize={12}
                fontFamily="sans-serif"
                fontWeight={600}
                fill={canvasTheme.textColor}
                pointerEvents="none"
              >
                {scene.title}
              </text>
            </g>
            {onEditScene !== undefined && (
              <g
                data-role="scene-frame-edit"
                data-testid="scene-frame-edit"
                role="button"
                tabIndex={0}
                aria-label={`编辑场景 ${scene.title}`}
                style={{ cursor: 'pointer' }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  event.currentTarget.focus({ preventScroll: true })
                  onEditScene(scene.id)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  onEditScene(scene.id)
                }}
              >
                <rect
                  x={
                    bar.x +
                    bar.width -
                    REFLOW_BUTTON_WIDTH -
                    HEADER_BUTTON_GAP -
                    (onReflowScene !== undefined ? REFLOW_BUTTON_WIDTH + HEADER_BUTTON_GAP : 0)
                  }
                  y={bar.y + (SCENE_FRAME_TITLE_HEIGHT - REFLOW_BUTTON_HEIGHT) / 2}
                  width={REFLOW_BUTTON_WIDTH}
                  height={REFLOW_BUTTON_HEIGHT}
                  rx={4}
                  fill={canvasTheme.background}
                  stroke={canvasTheme.borderColor}
                  strokeWidth={1}
                />
                <text
                  x={
                    bar.x +
                    bar.width -
                    REFLOW_BUTTON_WIDTH / 2 -
                    HEADER_BUTTON_GAP -
                    (onReflowScene !== undefined ? REFLOW_BUTTON_WIDTH + HEADER_BUTTON_GAP : 0)
                  }
                  y={bar.y + 16}
                  textAnchor="middle"
                  fontSize={12}
                  fontFamily="sans-serif"
                  fill={canvasTheme.textColor}
                  pointerEvents="none"
                >
                  编辑
                </text>
              </g>
            )}
            {onReflowScene !== undefined && (
              <g
                data-role="scene-frame-reflow"
                data-testid="scene-frame-reflow"
                role="button"
                tabIndex={0}
                aria-label={`重排场景 ${scene.title}`}
                style={{ cursor: 'pointer' }}
                // 按钮自己消化指针事件：平移/创建模式下点重排不应同时带动舞台手势
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  event.currentTarget.focus({ preventScroll: true })
                  onReflowScene(scene.id)
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  onReflowScene(scene.id)
                }}
              >
                <rect
                  x={bar.x + bar.width - REFLOW_BUTTON_WIDTH - 6}
                  y={bar.y + (SCENE_FRAME_TITLE_HEIGHT - REFLOW_BUTTON_HEIGHT) / 2}
                  width={REFLOW_BUTTON_WIDTH}
                  height={REFLOW_BUTTON_HEIGHT}
                  rx={4}
                  fill={canvasTheme.background}
                  stroke={canvasTheme.borderColor}
                  strokeWidth={1}
                />
                <text
                  x={bar.x + bar.width - REFLOW_BUTTON_WIDTH / 2 - 6}
                  y={bar.y + 16}
                  textAnchor="middle"
                  fontSize={12}
                  fontFamily="sans-serif"
                  fill={canvasTheme.textColor}
                  pointerEvents="none"
                >
                  重排
                </text>
              </g>
            )}
          </g>
        )
      })}
    </g>
  )
})
