import type { CanvasDocument } from '../shared/element'

/** 与 CanvasStore 级联删除顺序一致，供审批试算与实际提交前的范围检查共用。 */
export function expandDeletedIds(elements: CanvasDocument['elements'], ids: readonly string[]) {
  const deleted = new Set(ids)
  if (!deleted.size) return deleted
  const nodes = Object.values(elements)
  for (const element of nodes) {
    if (element.sceneId && deleted.has(element.sceneId)) deleted.add(element.id)
  }
  for (const element of nodes) {
    if (
      element.type === 'connector' &&
      (deleted.has(element.fromId) || deleted.has(element.toId))
    ) {
      deleted.add(element.id)
    }
  }
  return deleted
}
