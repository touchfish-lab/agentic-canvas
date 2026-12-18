import {
  routeEdge,
  crosses,
  layoutCards,
  containers,
  encloses,
  groupsExistingCards,
} from '../../canvas/layout/spatial'
/**
 * 画布结构健康体检纯规则引擎（成员 C · 组 4 主动发现画布问题并提出建议）。
 *
 * 仅依赖 CanvasDocument、shared/geometry 与 elementDisplayName 的纯函数，单机离线运行：
 * - isolated-node：自由图形节点未接入任何自由连线（隔离 scene 内部受控卡片）；
 * - duplicate-content：同类型自由可见节点存在完全一致的非空文本内容（隔离表格等模板单元格）；
 * - hierarchy-disorder：自由有向连线存在双向直接互连环路，或主轴流向明确的图谱出现逆向折返连线；
 * - overlapping-elements：自由节点实际重叠或路由穿过非端点卡片（隔离同一 scene 内部设计层叠）；
 * - unnamed-shape：未填写说明文案的空白自由图形节点。
 *
 * 建议文案里提到的元素一律用 elementDisplayName 的可定位名称指代（类型 + 名称，或方位 + 类型），
 * 不出现元素 ID；调用方可通过 InspectCanvasOptions.draftElementIds 声明「尚未定稿」的元素
 * （用户刚手工新建、还没来得及输入文字），这些元素暂不参与任何规则，避免刚落笔就被判定有问题。
 */

import type { CanvasDocument, CanvasElement, ConnectorElement } from '../../shared/element'
import {
  type BoundingBox,
  boundingBoxCenter,
  boundingBoxesOverlap,
  computeBoundingBox,
} from '../../shared/geometry'
import { describeElements, formatElementNameList } from '../../canvas/elementDisplayName'

export type CanvasRuleCategory =
  | 'isolated-node'
  | 'duplicate-content'
  | 'hierarchy-disorder'
  | 'overlapping-elements'
  | 'unnamed-shape'

export const ALL_CANVAS_RULE_CATEGORIES: readonly CanvasRuleCategory[] = [
  'isolated-node',
  'duplicate-content',
  'hierarchy-disorder',
  'overlapping-elements',
  'unnamed-shape',
]

export type CanvasRuleSeverity = 'warning' | 'info'

export interface CanvasRuleFinding {
  readonly id: string
  readonly kind: CanvasRuleCategory
  readonly severity: CanvasRuleSeverity
  readonly title: string
  readonly detail: string
  readonly elementIds: readonly string[]
  readonly recommendedTool:
    'connect_elements' | 'update_elements' | 'delete_elements' | 'arrange_elements' | 'reflow_scene'
  readonly suggestion: string
}

export interface CanvasInspectionCounts {
  readonly totalVisibleNodes: number
  readonly freeVisibleNodes: number
  readonly connectors: number
  readonly scenes: number
  readonly findings: number
}

export interface CanvasInspectionReport {
  readonly score: number
  readonly summary: string
  readonly counts: CanvasInspectionCounts
  readonly findings: readonly CanvasRuleFinding[]
}

export interface InspectCanvasOptions {
  readonly categories?: readonly CanvasRuleCategory[]
  readonly overlapRatioThreshold?: number
  /**
   * 尚未定稿的元素 ID：用户刚手工新建、还没来得及输入文字的元素。
   * 这些元素视同尚未参与构图，不参与任何规则的检出，也不计入评分扣分。
   */
  readonly draftElementIds?: readonly string[]
}

const DEFAULT_OVERLAP_RATIO_THRESHOLD = 0.04

/** 建议文案里最多点名的元素个数，超出部分折叠为「等 N 个元素」 */
const NAMED_ELEMENT_LIMIT = 3

/**
 * 用可定位的名称指代一批元素（有名称用「类型「名称」」，无名称用「方位的类型」）。
 * 无名元素的方位要对照整张画布才能算出，这里只给前 limit 个取名以控制大开销，
 * 其余元素折叠为「等 N 个元素」。
 */
function nameElements(
  document: CanvasDocument,
  ids: readonly string[],
  limit: number = NAMED_ELEMENT_LIMIT,
): string {
  const shown = formatElementNameList(describeElements(document, ids.slice(0, limit)), limit)
  return ids.length > limit ? `${shown} 等 ${ids.length} 个元素` : shown
}

function intersectionArea(left: BoundingBox, right: BoundingBox): number {
  if (!boundingBoxesOverlap(left, right)) return 0
  const overlapX = Math.max(
    0,
    Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x),
  )
  const overlapY = Math.max(
    0,
    Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y),
  )
  return overlapX * overlapY
}

function detectIsolatedNodes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  connectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  const freeShapes = layoutCards(freeNodes).filter((node) => node.type === 'shape')
  if (freeShapes.length === 0) return undefined
  const connectedIds = new Set<string>()
  for (const connector of connectors) {
    connectedIds.add(connector.fromId)
    connectedIds.add(connector.toId)
  }
  const frames = containers(freeNodes)
  const backgrounds = freeNodes.filter((node) => frames.has(node.id))
  // 仅对有表头且至少两列完整对齐的单元格豁免。普通对齐的业务卡仍需体检。
  const tableIds = new Set<string>()
  const headers = freeShapes.filter((cell) =>
    /^(阶段|负责人|责任人|任务|待办|事项|截止时间|截止日期|状态|优先级|日期|时间|项目|名称|说明|食材|调料|用量|分工)$/.test(
      cell.text.trim(),
    ),
  )
  const aligned = (a: number, b: number) => Math.abs(a - b) <= 12
  for (const left of headers) {
    for (const right of headers) {
      if (
        right.position.x < left.position.x + left.size.width - 12 ||
        !aligned(left.position.y, right.position.y)
      )
        continue
      const below = (header: typeof left) =>
        freeShapes.filter(
          (cell) =>
            cell.position.y >= header.position.y + header.size.height - 12 &&
            aligned(cell.position.x, header.position.x) &&
            Math.abs(cell.size.width - header.size.width) <= 16,
        )
      const second = below(right)
      for (const a of below(left)) {
        const b = second.find(
          (other) =>
            aligned(a.position.y, other.position.y) && aligned(a.size.height, other.size.height),
        )
        if (b) tableIds.add(left.id).add(right.id).add(a.id).add(b.id)
      }
    }
  }
  const isolated = freeShapes.filter(
    (shape) =>
      !connectedIds.has(shape.id) &&
      !tableIds.has(shape.id) &&
      !backgrounds.some((frame) => encloses(frame, shape)) &&
      !/^(?:食材|调料|配料|参考资料|备注)[：:\n]/.test(shape.text.trim()),
  )
  if (isolated.length === 0) return undefined
  // 若整个画布尚未创建任何连线，至少存在 3 个自由图形节点再提示缺少关联
  if (connectors.length === 0 && freeShapes.length < 3) return undefined

  const names = nameElements(
    document,
    isolated.map((item) => item.id),
  )
  return {
    id: 'rule-isolated-node',
    kind: 'isolated-node',
    severity: 'warning',
    title: `发现 ${isolated.length} 个孤立图形节点`,
    detail: `${names} 尚未与其余节点建立连线，流程结构可能存在断点。`,
    elementIds: isolated.map((item) => item.id),
    recommendedTool: 'connect_elements',
    suggestion: `请结合业务前后关系调用 connect_elements 为 ${names} 补充连线，保留表头、注释和背景。`,
  }
}

function detectDuplicateContent(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const buckets = new Map<string, CanvasElement[]>()
  for (const node of freeNodes) {
    if (node.type !== 'shape' && node.type !== 'text') continue
    const normalized = node.text.trim()
    if (normalized === '') continue
    const key = `${node.type}:${normalized}`
    const group = buckets.get(key)
    if (group === undefined) buckets.set(key, [node])
    else group.push(node)
  }
  const duplicates = [...buckets.values()].filter((group) => group.length >= 2)
  if (duplicates.length === 0) return undefined

  const names = nameElements(
    document,
    duplicates.slice(0, 2).map((group) => group[0]!.id),
  )
  return {
    id: 'rule-duplicate-content',
    kind: 'duplicate-content',
    severity: 'info',
    title: `发现 ${duplicates.length} 组重复文案节点`,
    detail: `相同类型的自由节点包含重复文本 ${names}，可能造成读者语义混淆或存在误建副本。`,
    elementIds: duplicates.flat().map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `请调用 update_elements 为重复节点 ${names} 补充具体区分名称，或用 delete_elements 清理重复副本。`,
  }
}

function detectHierarchyDisorder(
  document: CanvasDocument,
  connectors: readonly ConnectorElement[],
): CanvasRuleFinding | undefined {
  if (connectors.length < 2) return undefined
  const elements = document.elements
  // 主轴流向逆序检测（当自由连线多数按同向流转时，逆向折返视为层级流向错乱）
  interface FlowVector {
    readonly connector: ConnectorElement
    readonly dx: number
    readonly dy: number
    readonly from: CanvasElement
    readonly to: CanvasElement
  }
  const vectors: FlowVector[] = []
  for (const connector of connectors) {
    const from = elements[connector.fromId]
    const to = elements[connector.toId]
    if (
      from === undefined ||
      to === undefined ||
      from.sceneId !== undefined ||
      to.sceneId !== undefined
    ) {
      continue
    }
    const cFrom = boundingBoxCenter(computeBoundingBox(from.position, from.size))
    const cTo = boundingBoxCenter(computeBoundingBox(to.position, to.size))
    vectors.push({ connector, dx: cTo.x - cFrom.x, dy: cTo.y - cFrom.y, from, to })
  }

  const horizontalCount = vectors.filter(
    (v) => Math.abs(v.dx) >= Math.abs(v.dy) && Math.abs(v.dx) > 24,
  ).length
  const verticalCount = vectors.filter(
    (v) => Math.abs(v.dy) > Math.abs(v.dx) && Math.abs(v.dy) > 24,
  ).length

  const axis = horizontalCount >= verticalCount ? 'dx' : 'dy'
  const votes = vectors.filter((v) => Math.abs(v[axis]) > 24)
  const balance = votes.reduce((sum, v) => sum + Math.sign(v[axis]), 0)
  // 双向票数相等时，使用标准从左到右、从上到下顺序核实回边；不据此判定普通逆序。
  const sign = Math.sign(balance) || 1
  const outgoing = new Map<string, string[]>()
  for (const v of vectors) {
    if (v[axis] * sign <= 24) continue
    const next = outgoing.get(v.from.id) ?? []
    next.push(v.to.id)
    outgoing.set(v.from.id, next)
  }
  const isReturn = (v: FlowVector) => {
    if (v[axis] * sign >= -24) return false
    const text = v.connector.text ?? ''
    const verification =
      v.from.type === 'shape' &&
      v.from.shapeKind === 'diamond' &&
      v.to.type === 'shape' &&
      /验证码/.test(v.to.text) &&
      /^(否|校验失败|验证失败)$/.test(text)
    if (
      !verification &&
      !/(?:重新|再次)(?:订阅|提交|申诉|申请|审核|审批|校验|验证|检查|上传|执行|发起)|补扣成功|续费解冻|解冻成功|重试|重审|返工|退回(?:补充|修改|上一步)|回到(?:上一步|初始|前一状态)|\b(?:retry|resubmit|reapply|recheck)\b/i.test(
        text,
      )
    )
      return false
    const reachable = new Set([v.to.id])
    for (const id of reachable) {
      if (id === v.from.id) return true
      for (const next of outgoing.get(id) ?? []) reachable.add(next)
    }
    return false
  }
  const candidates = vectors.filter((v) => !isReturn(v))
  const freeConnectors = candidates.map((v) => v.connector)
  const directedPairs = new Map<string, ConnectorElement>()
  const disorderedConnectorIds = new Set<string>()
  const reasons: string[] = []

  // 1. 双向直接互连环路检测（A -> B 同时存在 B -> A）
  for (const connector of freeConnectors) {
    const fromEl = elements[connector.fromId]
    const toEl = elements[connector.toId]
    if (
      fromEl === undefined ||
      toEl === undefined ||
      fromEl.sceneId !== undefined ||
      toEl.sceneId !== undefined
    ) {
      continue
    }
    const reverse = directedPairs.get(`${connector.toId}=>${connector.fromId}`)
    if (reverse !== undefined) {
      disorderedConnectorIds.add(connector.id)
      disorderedConnectorIds.add(reverse.id)
      if (reasons.length < 2) {
        const [fromName, toName] = describeElements(document, [fromEl.id, toEl.id])
        reasons.push(`${fromName} 与 ${toName} 存在双向互连环路`)
      }
    } else {
      directedPairs.set(`${connector.fromId}=>${connector.toId}`, connector)
    }
  }

  // 票数相等时仅用非回边打破平局，保留与合法回边并行的普通错连。
  const majoritySign = Math.sign(
    balance ||
      candidates.reduce((sum, v) => sum + (Math.abs(v[axis]) > 24 ? Math.sign(v[axis]) : 0), 0),
  )
  if (votes.filter((v) => v[axis] * majoritySign > 24).length >= 2) {
    for (const vector of candidates) {
      if (vector[axis] * majoritySign >= -24) continue
      disorderedConnectorIds.add(vector.connector.id)
      if (reasons.length < 2) {
        const [fromName, toName] = describeElements(document, [vector.from.id, vector.to.id])
        reasons.push(`${fromName} → ${toName} ${axis === 'dx' ? '流向与主轴相反' : '纵向层级逆序'}`)
      }
    }
  }

  if (disorderedConnectorIds.size === 0) return undefined

  const relatedNodeIds = new Set<string>()
  for (const connector of freeConnectors) {
    if (!disorderedConnectorIds.has(connector.id)) continue
    relatedNodeIds.add(connector.fromId)
    relatedNodeIds.add(connector.toId)
  }

  return {
    id: 'rule-hierarchy-disorder',
    kind: 'hierarchy-disorder',
    severity: 'warning',
    title: `发现 ${disorderedConnectorIds.size} 条连线存在层级或流向混乱`,
    detail: reasons.join('；'),
    elementIds: [...relatedNodeIds, ...disorderedConnectorIds],
    recommendedTool: 'arrange_elements',
    suggestion:
      '建议调用 arrange_elements 优先用紧凑 grid，保护标题和分区，禁止将分支图排成长行或补造关联， 重新梳理上下游坐标，保持层级流向一致。',
  }
}

function detectOverlappingElements(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
  edges: readonly ConnectorElement[],
  ratioThreshold: number,
): CanvasRuleFinding | undefined {
  const overlapIds = new Set<string>()
  const reportedPairs: Array<readonly [string, string]> = []
  for (let i = 0; i < freeNodes.length; i += 1) {
    for (let j = i + 1; j < freeNodes.length; j += 1) {
      const left = freeNodes[i]!
      const right = freeNodes[j]!
      if (
        (left.type === 'shape' && encloses(left, right)) ||
        (right.type === 'shape' && encloses(right, left))
      )
        continue
      const boxA = computeBoundingBox(left.position, left.size)
      const boxB = computeBoundingBox(right.position, right.size)
      const inter = intersectionArea(boxA, boxB)
      if (inter <= 0) continue
      const minArea = Math.max(1, Math.min(boxA.width * boxA.height, boxB.width * boxB.height))
      if (
        inter / minArea >
        (left.type === 'text' || right.type === 'text'
          ? Math.max(0.3, ratioThreshold)
          : ratioThreshold)
      ) {
        overlapIds.add(left.id)
        overlapIds.add(right.id)
        if (reportedPairs.length < 2) reportedPairs.push([left.id, right.id])
      }
    }
  }
  // 使用渲染器实际选择的路径。已绕开的障碍、端点和背景不算穿卡。
  const frames = containers(freeNodes)
  const cards = freeNodes.filter((n) => !frames.has(n.id))
  const crossings: string[] = []
  for (const edge of edges) {
    const from = document.elements[edge.fromId],
      to = document.elements[edge.toId]
    if (!from || !to || from.sceneId || to.sceneId) continue
    const path = routeEdge(edge, document.elements)
    for (const card of cards) {
      if (card === from || card === to) continue
      if (!path.some((point, i) => i > 0 && crosses(path[i - 1]!, point, card))) continue
      overlapIds.add(edge.id).add(card.id)
      if (crossings.length < 2) {
        const [a, b, c] = describeElements(document, [from.id, to.id, card.id])
        crossings.push(`${a} → ${b} 的连线穿过${c}`)
      }
    }
  }
  if (overlapIds.size === 0) return undefined

  // 点名的几组重叠元素放在一起取名：同方位的无名元素按序号区分，组与组之间不会重名
  const namedIds = [...new Set(reportedPairs.flat())]
  const nameById = new Map(
    describeElements(document, namedIds).map((name, index) => [namedIds[index]!, name]),
  )
  const pairs = reportedPairs.map(
    ([leftId, rightId]) => `${nameById.get(leftId)} 与 ${nameById.get(rightId)}`,
  )

  return {
    id: 'rule-overlapping-elements',
    kind: 'overlapping-elements',
    severity: 'warning',
    title: `${overlapIds.size} 个自由元素存在明显重叠遮挡`,
    detail: [
      pairs.length
        ? `${pairs.join('、')} 交集面积占比超过 ${Math.round(ratioThreshold * 100)}%，影响元素可读性。`
        : '',
      ...crossings,
    ]
      .filter(Boolean)
      .join('；'),
    elementIds: [...overlapIds],
    recommendedTool: 'arrange_elements',
    suggestion: crossings.length
      ? '请调整被遮挡的卡片位置或连线锚点，保留原有业务关系。'
      : '建议调用 arrange_elements 为重叠元素重新计算互不重叠的安全坐标。',
  }
}

function detectUnnamedShapes(
  document: CanvasDocument,
  freeNodes: readonly CanvasElement[],
): CanvasRuleFinding | undefined {
  const emptyShapes = freeNodes.filter(
    (node) => node.type === 'shape' && !node.text.trim() && !groupsExistingCards(node, freeNodes),
  )
  if (emptyShapes.length === 0) return undefined

  const names = nameElements(
    document,
    emptyShapes.map((item) => item.id),
  )
  return {
    id: 'rule-unnamed-shape',
    kind: 'unnamed-shape',
    severity: 'info',
    title: `${emptyShapes.length} 个图形尚未填写标题说明`,
    detail: `${names} 为空白图形，尚未填写文字，对话上下文与语义检索均无法识别其含义。`,
    elementIds: emptyShapes.map((item) => item.id),
    recommendedTool: 'update_elements',
    suggestion: `建议调用 update_elements 为 ${names} 补充明确的业务说明文本。`,
  }
}

/** 对画布文档执行离线纯规则结构健康检测，产出结构化体检报告。 */
export function inspectCanvasDocument(
  document: CanvasDocument,
  options: InspectCanvasOptions = {},
): CanvasInspectionReport {
  const activeCategories = new Set<CanvasRuleCategory>(
    options.categories ?? ALL_CANVAS_RULE_CATEGORIES,
  )
  const overlapThreshold = options.overlapRatioThreshold ?? DEFAULT_OVERLAP_RATIO_THRESHOLD
  const draftIds = options.draftElementIds ?? []

  const allElements = Object.values(document.elements)
  const visibleNodes = allElements.filter(
    (element) => element.type !== 'connector' && element.type !== 'scene',
  )
  // 排除隶属 scene 的受控模板子元素与连线，防止对海报叠加背景与表格单元格误报
  const freeNodes = visibleNodes.filter((element) => element.sceneId === undefined)
  const connectors = allElements.filter(
    (element): element is ConnectorElement => element.type === 'connector',
  )
  const freeConnectors = connectors.filter((connector) => connector.sceneId === undefined)
  const scenes = allElements.filter((element) => element.type === 'scene')

  // 尚未定稿的元素视同尚未参与构图：自身与两端连着它的连线都不参与规则检出
  let settledNodes = freeNodes
  let settledConnectors = freeConnectors
  if (draftIds.length > 0) {
    const draftSet = new Set(draftIds)
    settledNodes = freeNodes.filter((node) => !draftSet.has(node.id))
    settledConnectors = freeConnectors.filter(
      (connector) => !draftSet.has(connector.fromId) && !draftSet.has(connector.toId),
    )
  }

  const findings: CanvasRuleFinding[] = []
  if (activeCategories.has('isolated-node')) {
    const finding = detectIsolatedNodes(document, settledNodes, settledConnectors)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('overlapping-elements')) {
    const finding = detectOverlappingElements(
      document,
      settledNodes,
      settledConnectors,
      overlapThreshold,
    )
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('hierarchy-disorder')) {
    const finding = detectHierarchyDisorder(document, settledConnectors)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('duplicate-content')) {
    const finding = detectDuplicateContent(document, settledNodes)
    if (finding !== undefined) findings.push(finding)
  }
  if (activeCategories.has('unnamed-shape')) {
    const finding = detectUnnamedShapes(document, settledNodes)
    if (finding !== undefined) findings.push(finding)
  }

  const penalty = findings.reduce((sum, item) => sum + (item.severity === 'warning' ? 18 : 8), 0)
  const score = Math.max(0, 100 - penalty)
  const summary =
    findings.length === 0
      ? `画布健康评分 100 分（共 ${visibleNodes.length} 个可见元素、${connectors.length} 条连线），未发现结构异常。`
      : `画布健康评分 ${score} 分，检出 ${findings.length} 项结构建议：${findings.map((item) => item.title).join('；')}。`

  return {
    score,
    summary,
    counts: {
      totalVisibleNodes: visibleNodes.length,
      freeVisibleNodes: freeNodes.length,
      connectors: connectors.length,
      scenes: scenes.length,
      findings: findings.length,
    },
    findings,
  }
}
