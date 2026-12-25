import type { CanvasDocument, CanvasElement, ShapeElement, TextElement } from '../../shared/element'
import { hasInvertedConcreteAnchors } from '../../shared/geometry'
import {
  containers,
  encloses,
  isExtremeConnectorDetour,
  overlaps,
  routeEdge,
  segmentCrossesShape,
} from '../../canvas/layout/spatial'

/** 文本可以放在分区内，只有触及描边或跨过边界时才提示。 */
function touchesBorder(label: TextElement, frame: ShapeElement) {
  const stroke = (frame.style.strokeWidth ?? 1) / 2
  if (!overlaps(label, frame, stroke)) return false
  return (
    label.position.x <= frame.position.x + stroke ||
    label.position.y <= frame.position.y + stroke ||
    label.position.x + label.size.width >= frame.position.x + frame.size.width - stroke ||
    label.position.y + label.size.height >= frame.position.y + frame.size.height - stroke
  )
}

/** 写入后的几何快检；只检查自由图元，避免把场景模板层叠误判为冲突。 */
export function spatialWarnings(doc: CanvasDocument, affectedIds?: readonly string[]) {
  const changed = affectedIds && new Set(affectedIds)
  const relevant = (n: CanvasElement) => !changed || changed.has(n.id)
  const all = Object.values(doc.elements).filter((n) => !n.sceneId && n.type !== 'scene')
  const frames = containers(all)
  const backgrounds = all.filter((n): n is ShapeElement => frames.has(n.id))
  const nodes = all.filter((n) => n.type !== 'connector' && !frames.has(n.id))
  const connected = new Set<string>()
  const changedEndpoints = new Set<string>()
  for (const edge of all) {
    if (edge.type !== 'connector') continue
    connected.add(edge.fromId).add(edge.toId)
    if (changed?.has(edge.id)) changedEndpoints.add(edge.fromId).add(edge.toId)
  }
  const copies = new Map<string, ShapeElement[]>()
  const describe = (n: CanvasElement) => ({
    id: n.id,
    name: 'text' in n ? n.text?.slice(0, 48) || n.type : n.type,
  })
  const warnings: { kind: string; elements: ReturnType<typeof describe>[] }[] = []
  for (const [i, a] of nodes.entries()) {
    if (relevant(a) && (a.position.x < 0 || a.position.y < 0))
      warnings.push({ kind: '负坐标', elements: [describe(a)] })
    if (warnings.length >= 20) return warnings
    if (a.type === 'text') {
      for (const frame of backgrounds) {
        if ((relevant(a) || relevant(frame)) && touchesBorder(a, frame))
          warnings.push({ kind: '文字压框', elements: [describe(a), describe(frame)] })
        if (warnings.length >= 20) return warnings
      }
    }
    if (a.type === 'shape') {
      // 分行和逗号分隔的相同文案视为一组，仅标题相同的卡片仍分别保留。
      const key = a.text.replace(/[\s,，]+/gu, ' ').trim()
      if (key) {
        const group = copies.get(key) ?? []
        group.push(a)
        copies.set(key, group)
      }
    }
    for (let j = 0; j < i; j++) {
      const b = nodes[j]!
      if ((relevant(a) || relevant(b)) && overlaps(a, b))
        warnings.push({ kind: '重叠', elements: [describe(a), describe(b)] })
      if (warnings.length >= 20) return warnings
    }
  }
  // 连接到流程或收在分区内的节点有明确归属。只提示其余散落在框外的副本。
  const placed = (n: ShapeElement) => connected.has(n.id) || backgrounds.some((f) => encloses(f, n))
  const involved = (n: ShapeElement) => relevant(n) || changedEndpoints.has(n.id)
  for (const group of copies.values()) {
    if (group.length < 2) continue
    const originals = group.filter(placed)
    const original = originals.find(involved) ?? originals[0]
    if (!original) continue
    for (const copy of group) {
      if (placed(copy) || (!involved(copy) && !involved(original))) continue
      warnings.push({ kind: '疑似重复孤立节点', elements: [describe(copy), describe(original)] })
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
        points.some((p, i) => i > 0 && segmentCrossesShape(points[i - 1]!, p, n)),
    )
    if (hit) warnings.push({ kind: '连线需绕行', elements: [edge, a, b, hit].map(describe) })
    if (warnings.length >= 20) break
    if (relevant(edge) || relevant(a) || relevant(b)) {
      if (hasInvertedConcreteAnchors(a, b, edge.fromAnchor, edge.toAnchor)) {
        warnings.push({ kind: '连线锚点反向', elements: [edge, a, b].map(describe) })
      } else if (isExtremeConnectorDetour(points, a, b)) {
        warnings.push({ kind: '连线绕行过长', elements: [edge, a, b].map(describe) })
      }
      if (warnings.length >= 20) break
    }
  }
  return warnings
}
