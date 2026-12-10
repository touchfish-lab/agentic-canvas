/**
 * Scene Frame 容器的纯派生层（issue #199）。
 *
 * 只读当前元素字典推导 Frame 包围盒、归属集合与边界判定；
 * 不写 Store、不产生事务、不改场景布局引擎。
 */

import type { CanvasElement, SceneElement } from '../../shared/element'
import { computeBoundingBox } from '../../shared/geometry'

/** Frame 与子节点之间的留白，同时用于「拖出边界」容差 */
export const SCENE_FRAME_PADDING = 16
/** 标题栏高度，标题栏画在包围盒上方不遮挡子元素 */
export const SCENE_FRAME_TITLE_HEIGHT = 24

export interface SceneFrameBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface SceneFrameItem {
  readonly scene: SceneElement
  readonly box: SceneFrameBox
}

/** 归属且参与 Frame 几何的子元素：排除 scene 句柄与 connector 投影包围盒 */
export function sceneFrameChildren(
  elements: Readonly<Record<string, CanvasElement>>,
  sceneId: string,
  excludedId?: string,
): readonly CanvasElement[] {
  return Object.values(elements).filter(
    (element) =>
      element.id !== excludedId &&
      element.sceneId === sceneId &&
      element.type !== 'scene' &&
      element.type !== 'connector',
  )
}

/** 整框平移需要同步移动的归属元素:含 connector 的投影包围盒 */
export function sceneFrameMoveElements(
  elements: Readonly<Record<string, CanvasElement>>,
  sceneId: string,
): readonly CanvasElement[] {
  return Object.values(elements).filter(
    (element) => element.sceneId === sceneId && element.type !== 'scene',
  )
}

/** 归属子元素的原始包围盒（不含 padding），与 buildSceneElement 同一口径 */
export function sceneChildrenBox(
  elements: Readonly<Record<string, CanvasElement>>,
  sceneId: string,
  excludedId?: string,
): {
  readonly position: { readonly x: number; readonly y: number }
  readonly size: { readonly width: number; readonly height: number }
} {
  const children = sceneFrameChildren(elements, sceneId, excludedId)
  if (children.length === 0) {
    const scene = elements[sceneId]
    return {
      position: scene === undefined ? { x: 24, y: 24 } : { ...scene.position },
      size: scene === undefined ? { width: 1, height: 1 } : { ...scene.size },
    }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const element of children) {
    const box = computeBoundingBox(element.position, element.size)
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.width)
    maxY = Math.max(maxY, box.y + box.height)
  }
  return {
    position: { x: minX, y: minY },
    size: { width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) },
  }
}

/** 按归属子元素实时计算带 padding 的 Frame 包围盒 */
export function sceneFrameBox(
  scene: SceneElement,
  elements: Readonly<Record<string, CanvasElement>>,
): SceneFrameBox {
  const inner = sceneChildrenBox(elements, scene.id)
  return {
    x: inner.position.x - SCENE_FRAME_PADDING,
    y: inner.position.y - SCENE_FRAME_PADDING,
    width: inner.size.width + SCENE_FRAME_PADDING * 2,
    height: inner.size.height + SCENE_FRAME_PADDING * 2,
  }
}

/** 从当前文档派生全部 Frame，按 scene.id 稳定排序 */
export function collectSceneFrames(
  elements: Readonly<Record<string, CanvasElement>>,
): readonly SceneFrameItem[] {
  return Object.values(elements)
    .filter((element): element is SceneElement => element.type === 'scene')
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((scene) => ({ scene, box: sceneFrameBox(scene, elements) }))
}

/** 目标包围盒完全位于 Frame 内时仍归属；任一角越界即触发解绑 */
export function isInsideFrame(frame: SceneFrameBox, box: SceneFrameBox): boolean {
  return (
    box.x >= frame.x &&
    box.y >= frame.y &&
    box.x + box.width <= frame.x + frame.width &&
    box.y + box.height <= frame.y + frame.height
  )
}
