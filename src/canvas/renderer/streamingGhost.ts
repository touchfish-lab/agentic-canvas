/**
 * 流式生长虚影的渲染数据结构（Issue #201）。
 *
 * 位于 canvas/renderer 层以保持依赖方向单向（agent -> canvas -> shared），
 * 不修改 src/shared/，也不写入 CanvasStore 或影响真实元素的 data-element-id。
 */

import type { Point, ShapeKind, Size } from '../../shared/element'

/** 支持流式生长虚影预览的创建类工具名 */
export type StreamingGhostToolName = 'create_elements' | 'create_scene'

/** 节点类流式生长虚影（文本 / 图形 / 场景节点占位） */
export interface StreamingGhostNode {
  readonly kind: 'node'
  readonly key: string
  readonly callId: string
  readonly toolName: StreamingGhostToolName
  readonly elementType: 'text' | 'shape'
  readonly shapeKind?: ShapeKind
  readonly position: Point
  readonly size: Size
  readonly text?: string
}

/** 连线类流式生长虚影（同批起止节点均已解析时绘制） */
export interface StreamingGhostConnector {
  readonly kind: 'connector'
  readonly key: string
  readonly callId: string
  readonly toolName: StreamingGhostToolName
  readonly fromPoint: Point
  readonly toPoint: Point
}

export type StreamingGhostElement = StreamingGhostNode | StreamingGhostConnector
