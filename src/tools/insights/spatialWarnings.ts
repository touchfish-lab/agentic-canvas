import type { CanvasDocument, CanvasElement } from '../../shared/element'
import { containers, crosses, overlaps, routeEdge } from '../../canvas/layout/spatial'

/** 写入后的几何快检；只检查自由图元，避免把场景模板层叠误判为冲突。 */
export function spatialWarnings(doc: CanvasDocument, affectedIds?: readonly string[]) {
  const changed = affectedIds && new Set(affectedIds)
  const relevant = (n: CanvasElement) => !changed || changed.has(n.id)
  const all = Object.values(doc.elements).filter((n) => !n.sceneId && n.type !== 'scene')
  const frames = containers(all)
  const nodes = all.filter((n) => n.type !== 'connector' && !frames.has(n.id))
  const describe = (n: CanvasElement) => ({
    id: n.id,
    name: 'text' in n ? n.text?.slice(0, 48) || n.type : n.type,
  })
  const warnings: { kind: string; elements: ReturnType<typeof describe>[] }[] = []
  for (const [i, a] of nodes.entries()) {
    if (relevant(a) && (a.position.x < 0 || a.position.y < 0))
      warnings.push({ kind: '负坐标', elements: [describe(a)] })
    for (let j = 0; j < i; j++) {
      const b = nodes[j]!
      if ((relevant(a) || relevant(b)) && overlaps(a, b))
        warnings.push({ kind: '重叠', elements: [describe(a), describe(b)] })
      if (warnings.length >= 20) return warnings
    }
  }
  for (const edge of all) {
    if (edge.type !== 'connector') continue
    const a = doc.elements[edge.fromId],
      b = doc.elements[edge.toId]
    if (!a || !b) continue
    const points = routeEdge(edge, doc.elements)
    const hit = nodes.find(
      (n) =>
        n !== a &&
        n !== b &&
        (relevant(edge) || relevant(a) || relevant(b) || relevant(n)) &&
        points.some((p, i) => i > 0 && crosses(points[i - 1]!, p, n)),
    )
    if (hit) warnings.push({ kind: '连线需绕行', elements: [edge, a, b, hit].map(describe) })
    if (warnings.length >= 20) break
  }
  return warnings
}
