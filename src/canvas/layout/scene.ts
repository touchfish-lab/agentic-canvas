/** 场景持久化:把模板 spec、场景元数据元素和子元素放进同一条事务。 */

import type { CanvasDocument, CanvasElement, SceneElement } from '../../shared/element'
import { computeBoundingBox } from '../../shared/geometry'
import { layoutComparisonTable } from './comparisonTable'
import { layoutMindmap } from './mindmap'
import { layoutProductMindmap } from './productMindmap'
import { layoutProductPoster } from './productPoster'
import { layoutTimeline } from './timeline'
import { layoutSequence } from './sequence'
import { layoutEditorialPoster } from './editorialPoster'
import { layoutGantt } from './gantt'
import type { SceneLayout, SceneSpec } from './types'
import { validateSceneSpec } from './validate'

export function layoutScene(spec: SceneSpec): SceneLayout {
  switch (spec.template) {
    case 'product-poster':
      return layoutProductPoster(spec)
    case 'comparison-table':
      return layoutComparisonTable(spec)
    case 'timeline':
      return layoutTimeline(spec)
    case 'sequence':
      return layoutSequence(spec)
    case 'editorial-poster':
      return layoutEditorialPoster(spec)
    case 'mindmap':
      return layoutMindmap(spec)
    case 'gantt':
      return layoutGantt(spec)
    case 'product-mindmap':
      return layoutProductMindmap(spec)
  }
}

/** 给模板子元素加 sceneId,让它们能在重排时被识别和替换。 */
export function attachSceneId(
  elements: readonly CanvasElement[],
  sceneId: string,
): CanvasElement[] {
  return elements.map((element) => ({ ...element, sceneId }))
}

/** 场景元数据元素:不渲染,但参与事务、撤销和持久化。 */
export function buildSceneElement(
  spec: SceneSpec,
  sceneId: string,
  elements: readonly CanvasElement[],
): SceneElement {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const element of elements) {
    const box = computeBoundingBox(element.position, element.size)
    minX = Math.min(minX, box.x)
    minY = Math.min(minY, box.y)
    maxX = Math.max(maxX, box.x + box.width)
    maxY = Math.max(maxY, box.y + box.height)
  }
  const position = {
    x: Number.isFinite(minX) ? minX : 24,
    y: Number.isFinite(minY) ? minY : 24,
  }
  const size = {
    width: Number.isFinite(maxX) ? Math.max(1, maxX - position.x) : 1,
    height: Number.isFinite(maxY) ? Math.max(1, maxY - position.y) : 1,
  }
  return {
    id: sceneId,
    type: 'scene',
    template: spec.template,
    title: spec.title,
    spec: spec as unknown as Readonly<Record<string, unknown>>,
    position,
    size,
    style: {},
  }
}

/** 场景 spec 反序列化前的轻量检查;完整校验由 validateSceneSpec 负责。 */
export function sceneSpecOf(element: SceneElement): unknown {
  return element.spec
}

/**
 * 恢复保护:场景句柄存在但子元素为 0 时,按持久化 spec 重建。
 * 这类文档通常来自旧版 delete_elements 误删场景子元素;恢复后保持原 id 与 spec。
 */
export function repairEmptyScenes(document: CanvasDocument): {
  readonly document: CanvasDocument
  readonly repaired: number
} {
  const counts = new Map<string, number>()
  for (const element of Object.values(document.elements)) {
    const sceneId = (element as { sceneId?: unknown }).sceneId
    if (typeof sceneId === 'string') counts.set(sceneId, (counts.get(sceneId) ?? 0) + 1)
  }
  const elements: Record<string, CanvasElement> = { ...document.elements }
  let repaired = 0
  for (const element of Object.values(document.elements)) {
    if (element.type !== 'scene') continue
    if ((counts.get(element.id) ?? 0) > 0) continue
    const parsed = validateSceneSpec(element.spec)
    if (!parsed.ok) continue
    const layout = layoutScene(parsed.spec)
    const children = attachSceneId(layout.elements, element.id)
    elements[element.id] = buildSceneElement(parsed.spec, element.id, children)
    for (const child of children) elements[child.id] = child
    repaired += 1
  }
  if (repaired === 0) return { document, repaired }
  return {
    document: { ...document, elements, updatedAt: Date.now() },
    repaired,
  }
}
