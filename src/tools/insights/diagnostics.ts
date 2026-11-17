/**
 * 画布结构健康体检纯规则引擎(P1 主动发现画布问题并给出修复建议)。
 *
 * 复用 shared geometry 进行包围盒重叠计算，单机离线即可运行：
 * - isolated-node: 可见图形节点 >= 3 且没有任何连线关联的图形节点；
 * - overlapping-nodes: 两个可见节点面积交集超过较小节点面积的 35%；
 * - duplicate-text: 两个及以上同类型节点具有完全相同的非空文案；
 * - empty-shape: 未填写文本的空白图形节点。
 */

import type { CanvasDocument, CanvasElement, ConnectorElement } from '../../shared/element'
import { type BoundingBox, boundingBoxesOverlap, computeBoundingBox } from '../../shared/geometry'

function boxIntersectionArea(a: BoundingBox, b: BoundingBox): number {
  if (!boundingBoxesOverlap(a, b)) return 0
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  return xOverlap * yOverlap
}

export type CanvasHealthIssueKind =
  'isolated-node' | 'overlapping-nodes' | 'duplicate-text' | 'empty-shape'

export interface CanvasHealthIssue {
  readonly id: string
  readonly kind: CanvasHealthIssueKind
  readonly severity: 'warning' | 'info'
  readonly title: string
  readonly description: string
  readonly elementIds: readonly string[]
  readonly suggestedPrompt: string
}

export interface CanvasHealthReport {
  readonly issues: readonly CanvasHealthIssue[]
  readonly score: number
}

function displayName(element: CanvasElement): string {
  if ('text' in element && typeof element.text === 'string' && element.text.trim() !== '') {
    return `「${element.text.trim().slice(0, 16)}」`
  }
  return element.id.slice(0, 8)
}

export function analyzeCanvasHealth(document: CanvasDocument): CanvasHealthReport {
  const allElements = Object.values(document.elements)
  // 仅检测顶层自由节点,避免海报/时间线等 scene 内部卡片与背景图触发误报
  const nodes = allElements.filter(
    (element) =>
      element.type !== 'connector' && element.type !== 'scene' && element.sceneId === undefined,
  )
  const connectors = allElements.filter(
    (element): element is ConnectorElement =>
      element.type === 'connector' && element.sceneId === undefined,
  )
  const issues: CanvasHealthIssue[] = []

  // 1. 孤立图形节点检测(图形数 >= 3 且存在连线或足够多节点时)
  const shapeNodes = nodes.filter((element) => element.type === 'shape')
  if (shapeNodes.length >= 3) {
    const connectedIds = new Set<string>()
    for (const conn of connectors) {
      connectedIds.add(conn.fromId)
      connectedIds.add(conn.toId)
    }
    const isolated = shapeNodes.filter((node) => !connectedIds.has(node.id))
    if (isolated.length > 0 && isolated.length < shapeNodes.length) {
      const names = isolated.slice(0, 3).map(displayName).join('、')
      issues.push({
        id: 'issue-isolated-nodes',
        kind: 'isolated-node',
        severity: 'warning',
        title: `发现 ${isolated.length} 个孤立节点`,
        description: `节点 ${names} 尚未与画布其余结构建立连线关系，可能遗漏流程分支。`,
        elementIds: isolated.map((item) => item.id),
        suggestedPrompt: `请检查孤立节点 ${names} 与其他节点的逻辑关系，并为其补充合适连线或调整位置结构。`,
      })
    }
  }

  // 2. 高重叠遮挡节点检测
  const overlapIds = new Set<string>()
  const overlapPairs: string[] = []
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const left = nodes[i]!
      const right = nodes[j]!
      const boxA = computeBoundingBox(left.position, left.size)
      const boxB = computeBoundingBox(right.position, right.size)
      const inter = boxIntersectionArea(boxA, boxB)
      if (inter <= 0) continue
      const areaA = Math.max(1, boxA.width * boxA.height)
      const areaB = Math.max(1, boxB.width * boxB.height)
      if (inter / Math.min(areaA, areaB) > 0.35) {
        overlapIds.add(left.id)
        overlapIds.add(right.id)
        if (overlapPairs.length < 2) {
          overlapPairs.push(`${displayName(left)} 与 ${displayName(right)}`)
        }
      }
    }
  }
  if (overlapIds.size > 0) {
    issues.push({
      id: 'issue-overlapping-nodes',
      kind: 'overlapping-nodes',
      severity: 'warning',
      title: `${overlapIds.size} 个元素存在重叠遮挡`,
      description: `${overlapPairs.join('、')} 互相遮挡超过 35%，建议拉开间距保持版面整洁。`,
      elementIds: Array.from(overlapIds),
      suggestedPrompt: '当前画布存在节点重叠遮挡，请重新规划这些元素的位置坐标并拉开间距。',
    })
  }

  // 3. 同类型重复文案节点检测
  const textBuckets = new Map<string, CanvasElement[]>()
  for (const node of nodes) {
    if (node.type !== 'shape' && node.type !== 'text') continue
    const normalized = node.text.trim()
    if (normalized === '') continue
    const key = `${node.type}:${normalized}`
    const list = textBuckets.get(key)
    if (list === undefined) textBuckets.set(key, [node])
    else list.push(node)
  }
  const duplicateGroups = Array.from(textBuckets.values()).filter((list) => list.length >= 2)
  if (duplicateGroups.length > 0) {
    const dupIds = duplicateGroups.flat().map((item) => item.id)
    const sampleTexts = duplicateGroups
      .slice(0, 2)
      .map((group) => displayName(group[0]!))
      .join('、')
    issues.push({
      id: 'issue-duplicate-text',
      kind: 'duplicate-text',
      severity: 'info',
      title: `存在 ${duplicateGroups.length} 组重复文本元素`,
      description: `发现重复出现的标签内容：${sampleTexts}，请确认是否需要合并或区分子节点命名。`,
      elementIds: dupIds,
      suggestedPrompt: `请检查文本重复的节点 ${sampleTexts}，视情况合并重复节点或为其补充更具体的区分命名。`,
    })
  }

  // 4. 空白未命名图形检测
  const emptyShapes = shapeNodes.filter((shape) => shape.text.trim() === '')
  if (emptyShapes.length > 0) {
    issues.push({
      id: 'issue-empty-shapes',
      kind: 'empty-shape',
      severity: 'info',
      title: `${emptyShapes.length} 个图形尚未填写说明文本`,
      description: '图形内补充简短标题后，AI 能够更准确地理解其业务语义并协助连接整理。',
      elementIds: emptyShapes.map((item) => item.id),
      suggestedPrompt: '请结合画布上下文为空白图形节点补充清晰的业务名称。',
    })
  }

  const penalty = issues.reduce((sum, item) => sum + (item.severity === 'warning' ? 18 : 8), 0)
  return {
    issues,
    score: Math.max(20, 100 - penalty),
  }
}
